import { decodeBytes, encodeBytes, type UnsentChanges } from '@design-studio/document';

/** Belongs to this tab alone and is gone when the tab closes, but survives a reload. */
export function unsentChanges(
  fileId: string,
  userId: string,
  storage: Storage = sessionStorage,
): UnsentChanges {
  const key = `ds-unsent:${userId}:${fileId}`;
  return {
    read: () => {
      try {
        return (JSON.parse(storage.getItem(key) ?? '[]') as string[]).map(decodeBytes);
      } catch {
        return [];
      }
    },
    write: (updates) => {
      storage.removeItem(key);
      if (updates.length === 0) return;
      try {
        storage.setItem(key, JSON.stringify(updates.map(encodeBytes)));
      } catch {
        // There is no room for it. It was sent as well, which has to do.
      }
    },
  };
}
