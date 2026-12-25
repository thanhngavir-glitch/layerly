import type { PsdFile } from '../psd-library/library.js';
import type { LocalFile, LocalFolder, Seen } from './local-files.js';

/** A file on this computer that follows a file of the library. It is known to this browser only. */
export type Link = {
  id: string;
  psdId: string;
  projectId: string;
  /** What the file and its folder are called in the library. */
  name: string;
  folder: string;
  /** Where it is on this computer, as far as the browser tells. Never sent anywhere. */
  place: string[];
  handle: LocalFile;
  /** The folder the person gave access to, when it was not the file itself. */
  root?: LocalFolder;
  /** The linked folder it was found in. */
  folderId?: string;
  /** Whether newer versions of the library are written to this computer. */
  receives: boolean;
  /** What the computer and the library had in common last. Nothing before the first comparison. */
  synced: string | null;
  /**
   * What the app has written over since the person saved last. Photoshop may still have one of
   * these open, so the next save needs a closer look.
   */
  older: string[];
  seen?: Seen;
  /** Set right before the file is written, so that an interruption can be understood later. */
  writing?: { from: string; to: string };
  /** What was saved here from an older version. It is in the library too, next to the current one. */
  conflict?: { hash: string; versionId: string };
  /** When the app wrote the file last. */
  updatedAt?: number;
  /** The newest version the person was told about. */
  toldAbout?: string;
};

/** A folder on this computer whose Photoshop files belong to a folder of the library. */
export type FolderLink = {
  id: string;
  projectId: string;
  folder: string;
  handle: LocalFolder;
  receives: boolean;
  /** Files in it that should not be linked again, as ways through the folder. */
  ignored: string[];
};

export type LinkState =
  | { kind: 'checking' | 'synced' | 'updating' | 'conflict' }
  | { kind: 'uploading'; progress: number }
  /** Changed on this computer and not sent yet. */
  | { kind: 'changed'; reason: 'busy' | 'damaged' }
  | { kind: 'newer'; needsPermission: boolean }
  | { kind: 'disconnected'; reason: 'permission' | 'missing' | 'gone' | 'offline' }
  /** The person may not change the library any more, so nothing happens on either side. */
  | { kind: 'paused' }
  | { kind: 'failed'; message: string };

/** What the library says about a link. */
export type LibraryState = {
  id: string;
  /** What the folder is called. */
  folder: string;
  /** The version everybody sees. */
  versionId: string;
  /** Whether the history has what this computer has. */
  isKnown: boolean;
  psd: PsdFile;
};
export type SavedVersion = {
  version: { id: string; number: number; isConflict: boolean };
  psd: PsdFile;
};

export interface LinkStore {
  links(): Promise<Link[]>;
  link(id: string): Promise<Link | undefined>;
  putLink(link: Link): Promise<void>;
  removeLink(id: string): Promise<void>;
  folders(): Promise<FolderLink[]>;
  putFolder(folder: FolderLink): Promise<void>;
  removeFolder(id: string): Promise<void>;
  /** Where files are saved to for editing. */
  workFolder(): Promise<LocalFolder | undefined>;
  putWorkFolder(folder: LocalFolder): Promise<void>;
}
/** A file of the library that could be the one on this computer. */
export type Match = {
  psdId: string;
  projectId: string;
  folder: string;
  name: string;
  /** Whether the content is one of its versions. Otherwise only the name is the same. */
  isKnown: boolean;
};
export type LinkedBefore = { psdId: string; projectId: string; name: string; folder: string };
export interface SyncServer {
  /** Files that are gone from the library are not in the answer. */
  follow(links: { id: string; psdId: string; hash: string | null }[]): Promise<LibraryState[]>;
  unfollow(id: string): Promise<void>;
  fetchVersion(psdId: string, versionId: string): Promise<Blob>;
  /** Stores the content without doing anything with it. */
  store(content: Blob, onProgress?: (share: number) => void): Promise<unknown>;
  save(psdId: string, file: { hash: string; base: string; older: string[] }): Promise<SavedVersion>;
  restore(psdId: string, versionId: string, base: string): Promise<PsdFile>;
  match(files: { name: string; hash: string }[]): Promise<Match[][]>;
  add(projectId: string, file: { name: string; hash: string }): Promise<PsdFile>;
}
