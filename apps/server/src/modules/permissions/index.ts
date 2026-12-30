import type { FileRecord, TeamRole, User } from '../../db/schema.js';

/** Admins stand above the roles of the team, whatever role they had before. */
export type AccountRole = 'admin' | TeamRole;
/**
 * What not everybody may do. Everything else is open to everyone with an account: design files,
 * looking at the library, and answering and resolving comments.
 */
const CAPABILITIES = [
  'manageAccounts',
  'startComments',
  'deleteAnyComment',
  'editAnyComment',
  'writeLibrary',
  'pickVersions',
  'review',
] as const;
export type Capability = (typeof CAPABILITIES)[number];
export type Capabilities = Record<Capability, boolean>;

const BY_ROLE: Record<AccountRole, readonly Capability[]> = {
  admin: CAPABILITIES,
  boss: ['startComments', 'deleteAnyComment', 'writeLibrary', 'pickVersions', 'review'],
  lead: ['startComments', 'deleteAnyComment', 'writeLibrary', 'pickVersions', 'review'],
  dev: ['startComments'],
  art: ['writeLibrary'],
};
const REFUSALS: Record<Capability, { error: string; message: string }> = {
  manageAccounts: { error: 'admin_only', message: 'Only an admin can do this.' },
  startComments: {
    error: 'cannot_start_comments',
    message: 'Your role can reply to comments and resolve them, but not start new ones.',
  },
  deleteAnyComment: {
    error: 'not_your_comment',
    message: 'Only the person who wrote it can delete this.',
  },
  editAnyComment: {
    error: 'not_your_comment',
    message: 'Only the person who wrote it can change this.',
  },
  writeLibrary: {
    error: 'cannot_write_library',
    message: 'Your role can look at the PSD library, but not change anything in it.',
  },
  pickVersions: {
    error: 'cannot_pick_versions',
    message: 'Your role can see which version was picked, but not pick one.',
  },
  review: { error: 'cannot_review', message: 'Your role cannot see this list.' },
};

export const isAccountRole = (value: unknown): value is AccountRole =>
  typeof value === 'string' && Object.hasOwn(BY_ROLE, value);

export const roleOf = ({ isAdmin, role }: Pick<User, 'isAdmin' | 'role'>): AccountRole =>
  isAdmin ? 'admin' : role;

/** The only place that knows which role may do what. */
export function capabilitiesOf(user: User): Capabilities {
  const allowed = user.disabled ? [] : BY_ROLE[roleOf(user)];
  return Object.fromEntries(
    CAPABILITIES.map((capability) => [capability, allowed.includes(capability)]),
  ) as Capabilities;
}

/** Becomes the answer 403, wherever in the server it is thrown. */
export class NotAllowedError extends Error {
  readonly refusal: { error: string; message: string };
  constructor(capability: Capability) {
    super(REFUSALS[capability].message);
    this.refusal = REFUSALS[capability];
  }
}
export function assertMay(user: User, capability: Capability): void {
  if (!capabilitiesOf(user)[capability]) throw new NotAllowedError(capability);
}

export type Role = 'editor' | 'viewer';
/** What somebody may do in a folder of the library. */
export function roleFor(user: User, folder: { id: string }): Role | null {
  if (user.disabled || !folder.id || !user.id) return null;
  return capabilitiesOf(user).writeLibrary ? 'editor' : 'viewer';
}
/**
 * What somebody may do in a design file. This decides for every way to one. Everyone with an account
 * can work in a public file. A private one is for its owner alone, and an admin is no exception. For
 * whoever gets nothing here, the file must look as if it did not exist.
 */
export function fileRoleFor(
  user: Pick<User, 'id' | 'disabled'>,
  file: Pick<FileRecord, 'id' | 'ownerId' | 'isPrivate'>,
): Role | null {
  if (user.disabled || !file.id || !user.id) return null;
  return file.isPrivate && file.ownerId !== user.id ? null : 'editor';
}
