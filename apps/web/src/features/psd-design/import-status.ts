import { Signal } from '@design-studio/editor-engine';
import { describeNotes, type NoteGroup } from './design-notes.js';
import type { DesignNote } from '@design-studio/psd-io';

export type ImportReport = {
  /** The design file that the layers are in now. */
  fileId: string;
  /** What was brought in. */
  name: string;
  groups: NoteGroup[];
};
/** How many times something is on its way into the open file, and what to tell afterwards. */
export type ImportStatus = { running: number; report?: ImportReport };

export const importStatus = new Signal<ImportStatus>({ running: 0 });

export function dismissReport(): void {
  importStatus.publish({ ...importStatus.value, report: undefined });
}

/** Replaces what was told before. Nothing is shown when everything stayed as it was. */
export function report(fileId: string, name: string, notes: readonly DesignNote[]): void {
  const groups = describeNotes(notes);
  importStatus.publish({
    ...importStatus.value,
    report: groups.length > 0 ? { fileId, name, groups } : undefined,
  });
}

export async function whileImporting<T>(work: () => Promise<T>): Promise<T> {
  const change = (by: number) =>
    importStatus.publish({ ...importStatus.value, running: importStatus.value.running + by });
  change(1);
  try {
    return await work();
  } finally {
    change(-1);
  }
}
