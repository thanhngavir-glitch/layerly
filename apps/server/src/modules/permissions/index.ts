import type { FileRecord, User } from '../../db/schema.js';
export type Role = 'editor' | 'viewer';
/** The single authorization decision point. Phase 02 gives every active user editor access. */
export function roleFor(user: User, file: FileRecord): Role | null {
  if (user.disabled) return null;
  if (!file.id || !user.id) return null;
  return 'editor';
}
