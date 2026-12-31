import { randomUUID } from 'node:crypto';
import { comparePsd, type PsdChange } from '@design-studio/psd-io';
import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import type { User } from '../../db/schema.js';
import type { PsdLibrary } from '../psd-library/index.js';
import type { PsdAsset } from '../psd-library/tables.js';
import {
  readStatus,
  sendChanges,
  type CallProblem,
  type PlaneUser,
  type SentComment,
} from './client.js';
import type { PlaneConnection } from './connection.js';
import type { PlaneLink, PlaneLinks } from './links.js';
import { planeChanges, planeLinks } from './tables.js';

/** Plane limits how often it can be asked, so one answer serves everybody for a while. */
const REUSE_MS = 60_000;
/** What Plane takes in one comment. */
const MAX_SENT = 50;
const MAX_SHOWN = 500;
const MAX_LAYER = 255;

/** What somebody does with a PSD for a task, as the browser sees it. */
export type Work = {
  state: string;
  taken: { by: string[]; version: number; at: Date } | null;
  /** Only when it is later than the start. */
  replaced: { by: string | null; version: number; at: Date } | null;
  /** Whoever hears of a change when this person sends it. */
  tells: string[];
  /** The last change that was sent. */
  sent: { version: number; at: Date; url: string | null } | null;
};
export type Comparison = {
  fromVersion: number;
  toVersion: number;
  /** The contents of both versions. The older one may be gone, and its pictures with it. */
  fromHash: string | null;
  toHash: string;
  /** False when the layers of one of them cannot be read any more. */
  isKnown: boolean;
  changes: PsdChange[];
  /** How many are left out. */
  more: number;
  pictures: number[];
};
type Sent = { version: number; at: Date; url: string | null };

/** The version that whoever does the task has. */
export function inUse({ takenVersion, takenAt, replacedVersion, replacedAt }: PlaneLink) {
  if (takenVersion === null || !takenAt) return undefined;
  return replacedAt && replacedAt > takenAt ? replacedVersion! : takenVersion;
}

/** A cancelled task keeps the time it was started, but nobody works on it. */
export const isCancelled = ({ taskStatus }: PlaneLink) => taskStatus?.stateGroup === 'cancelled';

/** How both apps compare names. */
const compared = (name: string) => name.normalize('NFC').trim().toLowerCase();
/** The user of Plane's automations, which can start a task as well. */
const AUTOMATION = 'plane';

/** Follows the work on the tasks that PSDs are linked to, and tells it about new versions. */
export class PlaneWork {
  private readonly running = new Map<string, Promise<boolean>>();
  /** Who got no answer about which link a moment ago. */
  private readonly failed = new Set<string>();

  constructor(
    private readonly db: Database,
    private readonly connection: PlaneConnection,
    private readonly links: PlaneLinks,
    private readonly library: PsdLibrary,
  ) {}

  // ---- What Plane says

  /**
   * Asks Plane about the tasks of a PSD in the name of this person. What was known stays when
   * there is no answer. `isUrgent` asks even when the last answer is new.
   */
  async refresh(asset: PsdAsset, user: Pick<User, 'id' | 'name'>, isUrgent = false): Promise<void> {
    const current = await this.connection.current();
    if (!current) return;
    const plane = { ...current, userName: user.name };
    const found = await this.links.of({ psdId: asset.id }, current.workspaceId);
    const isDifferent = await Promise.all(
      found.map((link) => {
        const failure = `${link.code} ${user.id}`;
        const isKnown = link.checkedAt && Date.now() - link.checkedAt.getTime() < REUSE_MS;
        if (!link.planeLinkId || this.failed.has(failure) || (isKnown && !isUrgent)) return false;
        const running = this.running.get(link.code);
        if (running) return running;
        const work = this.ask(plane, link, failure).finally(() => this.running.delete(link.code));
        this.running.set(link.code, work);
        return work;
      }),
    );
    if (isDifferent.includes(true)) this.library.tasksChanged(asset.projectId);
  }

  /** Returns whether it is different from before. */
  private async ask(plane: PlaneUser, link: PlaneLink, failure: string): Promise<boolean> {
    const checkedAt = new Date();
    const status = await readStatus(plane, link.planeLinkId!);
    const isLink = eq(planeLinks.code, link.code);
    if ('problem' in status) {
      this.failed.add(failure);
      setTimeout(() => this.failed.delete(failure), REUSE_MS).unref();
      if (status.problem !== 'unsupported' || !link.taskStatus) return false;
      // The version stays noted. It may only be a proxy that answers while Plane is updated.
      await this.db.update(planeLinks).set({ taskStatus: null }).where(isLink);
      return true;
    }
    // Plane notes a start a little later than the state. Until then it names an older time, so
    // the version is worked out again whenever the time is another one.
    const { startedAt } = status;
    const start = startedAt && new Date(startedAt);
    const takenAt = start && (start > link.createdAt ? start : link.createdAt);
    const isSame = link.takenAt?.getTime() === (takenAt ? takenAt.getTime() : undefined);
    const takenVersion = isSame
      ? link.takenVersion
      : takenAt
        ? await this.library.versions.numberAt(link.psdId!, takenAt)
        : null;
    await this.db
      .update(planeLinks)
      .set({ taskStatus: status, checkedAt, takenVersion, takenAt: takenAt || null })
      .where(isLink);
    return !isSame || JSON.stringify(ordered(status)) !== JSON.stringify(ordered(link.taskStatus));
  }

  /** What is known about the work on these tasks, by the codes of their links. */
  async of(found: readonly PlaneLink[], user: User): Promise<Map<string, Work>> {
    const names = await this.library.team.names(found.map(({ replacedBy }) => replacedBy));
    const sent = await this.sentTo(found.map(({ code }) => code));
    return new Map(
      found.flatMap((link): [string, Work][] => {
        const { taskStatus, takenVersion, takenAt, replacedVersion, replacedAt } = link;
        if (!taskStatus) return [];
        const { state, assignees } = taskStatus;
        const starter = taskStatus.startedBy;
        const startedBy = starter && compared(starter.name) !== AUTOMATION ? starter : null;
        const doers = assignees.length > 0 ? assignees : startedBy ? [startedBy] : [];
        // The same rule as in Plane: nobody is told what they wrote.
        const isOther = ({ name }: { name: string }) => compared(name) !== compared(user.name);
        const others = assignees.filter(isOther);
        const told =
          others.length > 0 ? others : startedBy && isOther(startedBy) ? [startedBy] : [];
        const isTaken = takenVersion !== null && takenAt !== null && !isCancelled(link);
        const isReplaced = isTaken && replacedAt !== null && replacedAt > takenAt;
        const by = names.get(link.replacedBy ?? '')?.name ?? null;
        const work: Work = {
          state,
          taken: isTaken
            ? { by: doers.map(({ name }) => name), version: takenVersion, at: takenAt }
            : null,
          replaced: isReplaced ? { by, version: replacedVersion!, at: replacedAt } : null,
          tells: told.map(({ name }) => name),
          sent: sent.get(link.code) ?? null,
        };
        return [[link.code, work]];
      }),
    );
  }

  private async sentTo(codes: string[]): Promise<Map<string, Sent>> {
    if (codes.length === 0) return new Map();
    const rows = await this.db
      .selectDistinctOn([planeChanges.code])
      .from(planeChanges)
      .where(and(inArray(planeChanges.code, codes), isNotNull(planeChanges.sentAt)))
      .orderBy(planeChanges.code, desc(planeChanges.toVersion));
    return new Map(
      rows.map(({ code, toVersion, sentAt, url }) => [
        code,
        { version: toVersion, at: sentAt!, url },
      ]),
    );
  }

  // ---- What changed

  /**
   * What is different now from the version that is in use for the task. When that is the current
   * one there is nothing left to do, and then it is about the version `from` a comment names.
   */
  async compare(asset: PsdAsset, link: PlaneLink, from?: number): Promise<Comparison | undefined> {
    const used = inUse(link);
    if (used === undefined) return undefined;
    const isDone = used >= asset.version;
    const older = isDone && from && from < asset.version ? from : used;
    const [before, layers] = await Promise.all([
      this.library.layersAt(asset, older),
      asset.status === 'failed' ? undefined : this.library.layersOf(asset.hash),
    ]);
    const found = before && layers ? comparePsd(before.layers, layers) : undefined;
    const { changes = [], pictures = [] } = found ?? {};
    return {
      ...{ fromVersion: older, toVersion: asset.version },
      ...{ fromHash: before?.hash ?? null, toHash: asset.hash, isKnown: found !== undefined },
      changes: changes.slice(0, MAX_SHOWN),
      more: Math.max(0, changes.length - MAX_SHOWN),
      pictures,
    };
  }

  /**
   * Writes the changes on the task, once for each version, however often this is called. Returns
   * whom Plane told.
   */
  async send(
    plane: PlaneUser,
    asset: PsdAsset,
    link: PlaneLink,
    { fromVersion, toVersion, changes, more }: Comparison,
    note: string,
    address: string,
  ): Promise<SentComment | { problem: CallProblem }> {
    const isThis = and(eq(planeChanges.code, link.code), eq(planeChanges.toVersion, toVersion));
    const [made] = await this.db
      .insert(planeChanges)
      .values({ id: randomUUID(), code: link.code, fromVersion, toVersion })
      .onConflictDoNothing()
      .returning();
    const [row] = made ? [made] : await this.db.select().from(planeChanges).where(isThis);
    // Plane refused somebody else's try just now, and the row went with it.
    if (!row) return { problem: 'no_answer' };
    if (row.sentAt) return { url: row.url ?? '', mentioned: [] };
    const answer = await sendChanges(plane, link.planeLinkId!, {
      ...{ id: row.id, url: `${address}?from=${fromVersion}`, name: asset.name },
      ...{ fromVersion, toVersion, note },
      changes: changes.slice(0, MAX_SENT).map(({ kind, layer, detail }) => ({
        kind,
        layer: sendable(layer.slice(-MAX_LAYER)),
        detail: sendable(detail),
      })),
      more: more + Math.max(0, changes.length - MAX_SENT),
    });
    if ('problem' in answer) {
      // Only who made the row knows that Plane got nothing before.
      if (made && !answer.isAfterLoss && answer.problem !== 'no_answer')
        await this.db.delete(planeChanges).where(and(isThis, isNull(planeChanges.sentAt)));
      return { problem: answer.problem };
    }
    await this.db
      .update(planeChanges)
      .set({ sentAt: new Date(), url: answer.url, fromVersion })
      .where(isThis);
    this.library.tasksChanged(asset.projectId);
    return answer;
  }

  /** Somebody put this version in place. An older one than they had changes nothing. */
  async replace(asset: PsdAsset, link: PlaneLink, version: number, userId: string): Promise<void> {
    if (version <= inUse(link)!) return;
    await this.db
      .update(planeLinks)
      .set({ replacedVersion: version, replacedAt: new Date(), replacedBy: userId })
      .where(eq(planeLinks.code, link.code));
    this.library.tasksChanged(asset.projectId);
  }
}

/** The database gives the parts of an answer back in another order. */
const ordered = (status: PlaneLink['taskStatus']) =>
  status && [
    status.state,
    status.stateGroup,
    ...status.assignees.map(({ name }) => name),
    status.startedBy?.name,
  ];

/** Names of layers can have signs in them that no comment can show. */
const sendable = (text: string) => text.replace(/[\p{Cc}\p{Cs}]/gu, ' ');
