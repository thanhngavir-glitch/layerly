import type { DragEvent } from 'react';
import type { PsdFile } from './library.js';

/** Files of the library, as opposed to files of the computer. */
const PSDS = 'application/x-layerly-psds';

export const hasFiles = ({ dataTransfer }: DragEvent) => dataTransfer.types.includes('Files');
export const hasPsds = ({ dataTransfer }: DragEvent) => dataTransfer.types.includes(PSDS);

export function startPsdDrag({ dataTransfer }: DragEvent, files: readonly PsdFile[]): void {
  dataTransfer.effectAllowed = 'move';
  dataTransfer.setData(PSDS, JSON.stringify(files.map(({ id }) => id)));
  if (files.length < 2) return;
  const label = document.createElement('div');
  label.className = 'drag-count';
  label.textContent = `${files.length} files`;
  document.body.append(label);
  dataTransfer.setDragImage(label, 12, 12);
  // The browser has taken its picture by then.
  setTimeout(() => label.remove());
}

export function draggedPsds({ dataTransfer }: DragEvent): string[] {
  try {
    const ids: unknown = JSON.parse(dataTransfer.getData(PSDS));
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
