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

  async status(): Promise<PlaneStatus> {
    if (!this.secret) return { state: 'unavailable' };
    const [row] = await this.db.select().from(planeConnection);
    if (!row) return { state: 'off' };
    try {
      openKey(this.secret, row.encryptedKey);
    } catch {
      // Made with another secret, so it has to be connected again.
      return { state: 'off' };
    }
    return { state: 'on', address: row.address };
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
