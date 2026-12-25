import type { User } from '../../db/schema.js';
export type Role = 'editor' | 'viewer';
/** The single authorization decision point, for files and for folders of the library. */
export function roleFor(user: User, file: { id: string }): Role | null {
  if (user.disabled) return null;
  if (!file.id || !user.id) return null;
  return 'editor';
}
