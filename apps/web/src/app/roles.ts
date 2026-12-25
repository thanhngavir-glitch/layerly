import { useAppStore } from './store.js';

/** What somebody is in the team. What each role may do is decided by the server. */
export type Role = 'admin' | 'boss' | 'lead' | 'dev' | 'art';
export type Capabilities = {
  manageAccounts: boolean;
  startComments: boolean;
  deleteAnyComment: boolean;
  editAnyComment: boolean;
  writeLibrary: boolean;
  pickVersions: boolean;
  review: boolean;
};

export const ROLES: readonly { role: Role; label: string; detail: string }[] = [
  { role: 'admin', label: 'Admin', detail: 'Everything, and manages accounts and roles' },
  { role: 'boss', label: 'Boss', detail: 'Edits, comments, saves PSD files and picks versions' },
  { role: 'lead', label: 'Lead', detail: 'Edits, comments, saves PSD files and picks versions' },
  { role: 'dev', label: 'Dev', detail: 'Edits and comments, but cannot change PSD files' },
  { role: 'art', label: 'Art', detail: 'Edits and saves PSD files, and answers comments' },
];
export const roleLabel = (wanted: Role) => ROLES.find(({ role }) => role === wanted)!.label;

export const NO_NEW_COMMENTS =
  'Your role can reply to comments and resolve them, but not start new ones.';
export const NO_LIBRARY_CHANGES =
  'Your role can look at these files and download them, but not add or change any.';

/** Whether the signed-in person may do something right now. */
export const may = (capability: keyof Capabilities): boolean =>
  useAppStore.getState().user?.capabilities[capability] ?? false;
/** The same for a component, which follows when an admin changes the role. */
export const useMay = (capability: keyof Capabilities): boolean =>
  useAppStore(({ user }) => user?.capabilities[capability] ?? false);
