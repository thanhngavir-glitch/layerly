import type { IconName } from '../../ui/Icon.js';
import type { Link, LinkState } from './link.js';

export type Description = {
  label: string;
  /** What it means or what to do. */
  detail?: string;
  icon: IconName;
  tone: 'good' | 'busy' | 'attention';
  /** What the person can do about it right here. */
  action?: 'allow' | 'update' | 'compare';
};

export const REOPEN = 'If it is open in Photoshop, close it and open it again.';

/** Says how a linked file is doing, in words for people who draw. */
export function describeLink(link: Link, state: LinkState | undefined): Description {
  switch (state?.kind) {
    case 'synced':
      return { label: 'Synced', icon: 'check', tone: 'good' };
    case 'uploading': {
      const percent = Math.floor(state.progress * 100);
      const label = percent > 0 ? `Uploading ${percent}%` : 'Uploading…';
      return { label, icon: 'arrow-up-to-line', tone: 'busy' };
    }
    case 'updating':
      return { label: 'Updating this computer…', icon: 'arrow-down-to-line', tone: 'busy' };
    case 'changed':
      return {
        ...{ label: 'Changed on this computer', icon: 'clock' },
        ...(state.reason === 'busy'
          ? { tone: 'busy', detail: 'It is still being saved. It will be uploaded after that.' }
          : { tone: 'attention', detail: 'The file is not complete. Save it again in Photoshop.' }),
      };
    case 'newer':
      return {
        ...{ label: 'Newer version in the library', icon: 'arrow-down-to-line', tone: 'attention' },
        ...(state.needsPermission && link.receives
          ? { action: 'allow', detail: 'Allow changes to update this file.' }
          : { action: 'update', detail: 'This file is not updated by itself.' }),
      };
    case 'conflict':
      return {
        ...{ label: 'Conflict', icon: 'triangle-alert', tone: 'attention', action: 'compare' },
        detail: 'Somebody else saved too. Both versions are kept. Choose one.',
      };
    case 'disconnected':
      return {
        label: 'Not connected',
        icon: 'link-2',
        tone: 'attention',
        ...REASONS[state.reason],
      };
    case 'paused':
      return {
        ...{ label: 'Paused', icon: 'circle-alert', tone: 'attention' },
        detail: 'Your role cannot save to the library, so this file is not synced. It stays as it is.',
      };
    case 'failed':
      return {
        ...{ label: 'Not synced', icon: 'triangle-alert', tone: 'attention', action: 'update' },
        detail: state.message,
      };
    default:
      return { label: 'Checking…', icon: 'clock', tone: 'busy' };
  }
}

const REASONS: Record<
  (LinkState & { kind: 'disconnected' })['reason'],
  Pick<Description, 'detail' | 'action'>
> = {
  permission: { detail: 'The browser needs your permission again.', action: 'allow' },
  missing: { detail: 'The file was moved, renamed or deleted.', action: 'update' },
  gone: { detail: 'It was deleted from the library.' },
  offline: { detail: 'The library cannot be reached. It goes on by itself.' },
};
