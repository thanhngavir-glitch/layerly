import { randomInt } from 'node:crypto';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { Database } from '../../db/index.js';
import { removeLink, sendLink, type CallProblem, type PlaneUser } from './client.js';
import type { PlaneConnection } from './connection.js';
import { planeLinks } from './tables.js';

const SIGNS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const CODE_LENGTH = 6;

export type PlaneLink = typeof planeLinks.$inferSelect;
export type LinkTarget = { fileId: string; nodeId: string } | { psdId: string };
export type Confirmed =
  | { link: PlaneLink }
  | { problem: CallProblem | 'unconfirmed'; isAfterLoss: boolean }
  /** Somebody removed the link while Plane was asked. */
  | 'removed';

const newCode = () =>
  Array.from({ length: CODE_LENGTH }, () => SIGNS[randomInt(SIGNS.length)]).join('');

export class PlaneLinks {
  constructor(
    private readonly db: Database,
    private readonly connection: PlaneConnection,
    private readonly shareOrigin: string | undefined,
  ) {}

  /** What the short link of this code is, as Plane gets it. */
  addressOf(code: string, request: FastifyRequest): string {
    return `${this.shareOrigin ?? `${request.protocol}://${request.host}`}/s/${code}`;
  }

  async find(code: string): Promise<PlaneLink | undefined> {
    const rows = await this.db.select().from(planeLinks).where(eq(planeLinks.code, code));
    return rows[0];
  }

  /** The links of a whole file or of a PSD, in the order in which they were made. */
  async of(target: { fileId: string } | { psdId: string }, workspaceId?: string) {
    const isTarget =
      'fileId' in target
        ? eq(planeLinks.fileId, target.fileId)
        : eq(planeLinks.psdId, target.psdId);
    return this.db
      .select()
      .from(planeLinks)
      .where(and(isTarget, workspaceId ? eq(planeLinks.workspaceId, workspaceId) : undefined))
      .orderBy(asc(planeLinks.createdAt));
  }

  /**
   * The one link between this target and this task, made now if there is none. It is there before
   * Plane hears of it, so that Layerly always knows each link that Plane may have.
   */
  async keep(
    target: LinkTarget,
    task: { taskId: string; taskKey: string; taskName: string },
    workspaceId: string,
  ): Promise<{ link: PlaneLink; isNew: boolean }> {
    const isSame = and(
      eq(planeLinks.taskId, task.taskId),
      'psdId' in target
        ? eq(planeLinks.psdId, target.psdId)
        : and(eq(planeLinks.fileId, target.fileId), eq(planeLinks.nodeId, target.nodeId)),
    );
    for (;;) {
      const [made] = await this.db
        .insert(planeLinks)
        .values({ ...target, ...task, workspaceId, code: newCode() })
        .onConflictDoNothing()
        .returning();
      if (made) return { link: made, isNew: true };
      const [link] = await this.db.select().from(planeLinks).where(isSame);
      if (link) return { link, isNew: false };
      // Another link has this code already.
    }
  }

  /**
   * Sends the link to Plane and keeps what Plane says about it. Plane knows a link by its address.
   * When Layerly has another one since the link was made, Plane makes a second link, and the first
   * one goes, because its name would stay as it was.
   */
  async confirm(
    plane: PlaneUser,
    link: PlaneLink,
    name: string,
    request: FastifyRequest,
  ): Promise<Confirmed> {
    const sent = await sendLink(plane, link.taskId, {
      url: this.addressOf(link.code, request),
      name,
      kind: link.psdId ? 'psd' : 'scene',
    });
    if ('problem' in sent) return sent;
    const { linkId, task } = sent;
    if (link.planeLinkId && link.planeLinkId !== linkId) {
      const left = await removeLink(plane, link.planeLinkId);
      // Its ID stays here, so that the next change tries this again.
      if (left) return { ...left, isAfterLoss: false };
    }
    let saved: PlaneLink | undefined;
    try {
      [saved] = await this.db
        .update(planeLinks)
        .set({ planeLinkId: linkId, taskKey: task.key, taskName: task.name, taskUrl: task.url })
        .where(eq(planeLinks.code, link.code))
        .returning();
    } catch (error) {
      // The message of a failed query repeats its values, and the name of the task is one of them.
      const { code } = (error as { cause?: { code?: string } }).cause ?? {};
      request.log.error({ event: 'plane_link_not_saved', code });
      return { problem: 'unconfirmed', isAfterLoss: false };
    }
    if (saved) return { link: saved };
    const left = await removeLink(plane, linkId);
    if (left) request.log.warn({ event: 'plane_link_not_removed', problem: left.problem });
    return 'removed';
  }

  async delete(code: string): Promise<void> {
    await this.db.delete(planeLinks).where(eq(planeLinks.code, code));
  }

  /** For a link that Plane has refused. Somebody else may have confirmed it meanwhile. */
  async deleteUnconfirmed(code: string): Promise<void> {
    await this.db
      .delete(planeLinks)
      .where(and(eq(planeLinks.code, code), isNull(planeLinks.planeLinkId)));
  }

  /**
   * Reads the links of a file that is about to be deleted. What it returns removes them in Plane,
   * in the name of who deletes the file, and nobody has to wait for that.
   */
  async beforeFileRemoved(fileId: string) {
    const links = await this.of({ fileId });
    return (userName: string, request: FastifyRequest): void => {
      // A failed query would repeat its values in the message, so only the event is logged.
      void this.removeInPlane(links, userName, request).catch(() =>
        request.log.error({ event: 'plane_links_not_removed' }),
      );
    };
  }

  private async removeInPlane(links: PlaneLink[], userName: string, request: FastifyRequest) {
    const current = await this.connection.current();
    if (!current) return;
    const plane = { ...current, userName };
    for (const link of links) {
      // Plane would say 404 for a link of another workspace, and that must not count as removed.
      if (link.workspaceId !== current.workspaceId) continue;
      let linkId = link.planeLinkId;
      let problem: CallProblem | undefined;
      if (!linkId) {
        const sent = await sendLink(plane, link.taskId, {
          url: this.addressOf(link.code, request),
          name: 'Untitled',
          kind: 'scene',
        });
        if ('linkId' in sent) linkId = sent.linkId;
        // The task is gone for this person, and there is nothing more to try.
        else if (sent.problem !== 'not_found') problem = sent.problem;
      }
      if (linkId) problem = (await removeLink(plane, linkId))?.problem;
      if (problem) request.log.warn({ event: 'plane_link_not_removed', problem });
    }
  }
}
