import { api } from './api.js';
import type { PersonRef } from './comments-api.js';

/** Who can open a design file. */
export type FileAccess = {
  isPrivate: boolean;
  owner: PersonRef;
  /** The whole team saves into the PSD through this file, so it stays public. */
  belongsToPsd: boolean;
};

const pathOf = (fileId: string) => `/api/files/${encodeURIComponent(fileId)}/access`;

export const loadFileAccess = (fileId: string) => api<FileAccess>(pathOf(fileId));
export const saveFileAccess = (fileId: string, isPrivate: boolean) =>
  api<FileAccess>(pathOf(fileId), { method: 'PUT', body: JSON.stringify({ isPrivate }) });

/** The server says the same in both cases, so the page cannot know which one it is. */
export const NO_SUCH_FILE = 'This file is private or was deleted. Ask its owner to share it.';
