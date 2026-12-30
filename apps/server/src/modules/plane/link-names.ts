import type { FastifyRequest } from 'fastify';
import type { FileService } from '../files/service.js';
import type { PlaneConnection } from './connection.js';
import type { PlaneLinks } from './links.js';

/** Everybody in Plane can read the name of a link, so it must not tell anything of a private file. */
export const PRIVATE_NAME = 'Private design';

type Options = {
  links: PlaneLinks;
  connection: PlaneConnection;
  files: FileService;
  /** What a frame is called now. Nothing when it is gone. */
  frameName(fileId: string, nodeId: string): Promise<string | undefined>;
};

/** Keeps the names that Plane shows in step with who may open a file. */
export class LinkNames {
  /** One change after the other, so that the last one decides. */
  private readonly lanes = new Map<string, Promise<void>>();

  constructor(private readonly options: Options) {}

  /** Tells Plane the names of all links of a file again. Nobody has to wait for that. */
  renew(fileId: string, userName: string, request: FastifyRequest): void {
    const before = this.lanes.get(fileId) ?? Promise.resolve();
    const lane = before
      .then(() => this.send(fileId, userName, request))
      // A failed query would repeat its values in the message, so only the event is logged.
      .catch(() => request.log.error({ event: 'plane_links_not_renamed' }))
      .finally(() => {
        if (this.lanes.get(fileId) === lane) this.lanes.delete(fileId);
      });
    this.lanes.set(fileId, lane);
  }

  private async send(fileId: string, userName: string, request: FastifyRequest): Promise<void> {
    const { links, connection, files, frameName } = this.options;
    const current = await connection.current();
    if (!current) return;
    const plane = { ...current, userName };
    for (const link of await links.of({ fileId }, current.workspaceId)) {
      const file = await files.get(fileId);
      if (!file) return;
      const name = file.isPrivate ? PRIVATE_NAME : await frameName(fileId, link.nodeId!);
      const result = await links.confirm(plane, link, name ?? 'Untitled', request);
      if (typeof result === 'object' && 'problem' in result)
        request.log.warn({ event: 'plane_link_not_renamed', problem: result.problem });
    }
  }
}
