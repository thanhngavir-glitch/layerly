import { Signal } from '@design-studio/editor-engine';
import type { PsdFile } from '../psd-library/library.js';

export type SyncDialog =
  /** All files of this computer that are linked. */
  | { kind: 'files' }
  | { kind: 'edit'; psd: PsdFile }
  /** Explains why the browser is about to ask for access, and lets the person choose. */
  | { kind: 'allow'; linkIds: string[] }
  | { kind: 'conflict'; linkId: string }
  | { kind: 'versions'; psdId: string }
  | { kind: 'reconnect' }
  /** This browser cannot do it. */
  | { kind: 'unavailable'; psd?: PsdFile };

/** What the sync host shows on top of any page. */
export const syncDialog = new Signal<SyncDialog | undefined>(undefined);
export const openSyncDialog = (dialog: SyncDialog) => syncDialog.publish(dialog);
export const closeSyncDialog = () => syncDialog.publish(undefined);
