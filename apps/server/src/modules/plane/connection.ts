import type { Database } from '../../db/index.js';
import { openKey, sealKey } from './key-box.js';
import { planeConnection } from './tables.js';

/** What an admin is told. The key never leaves the server. */
export type PlaneStatus =
  | { state: 'unavailable' }
  | { state: 'off' }
  | { state: 'on'; address: string };

export class PlaneConnection {
  constructor(
    private readonly db: Database,
    private readonly secret: string | undefined,
  ) {}

  /** Without the secret no key can be kept. */
  get isSetUp(): boolean {
    return this.secret !== undefined;
  }

  /** What a call to Plane needs, when it is connected. */
  async current(): Promise<{ address: string; key: string; workspaceId: string } | undefined> {
    if (!this.secret) return undefined;
    const [row] = await this.db.select().from(planeConnection);
    if (!row) return undefined;
    try {
      const key = openKey(this.secret, row.encryptedKey);
      return { address: row.address, key, workspaceId: row.workspaceId };
    } catch {
      // Made with another secret, so it has to be connected again.
      return undefined;
    }
  }

  async status(): Promise<PlaneStatus> {
    if (!this.secret) return { state: 'unavailable' };
    const current = await this.current();
    return current ? { state: 'on', address: current.address } : { state: 'off' };
  }

  async save(address: string, key: string, workspaceId: string): Promise<void> {
    const row = { address, encryptedKey: sealKey(this.secret!, key), workspaceId };
    await this.db
      .insert(planeConnection)
      .values(row)
      .onConflictDoUpdate({ target: planeConnection.id, set: row });
  }

  async remove(): Promise<void> {
    await this.db.delete(planeConnection);
  }
}
