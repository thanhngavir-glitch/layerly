import { Signal } from '@design-studio/editor-engine';

/** Dialogs that can be opened from more than one page. */
export type AppDialog = 'change-password';
export const openDialog = new Signal<AppDialog | undefined>(undefined);

export function showDialog(dialog: AppDialog): void {
  openDialog.publish(dialog);
}

export function closeDialog(): void {
  openDialog.publish(undefined);
}
