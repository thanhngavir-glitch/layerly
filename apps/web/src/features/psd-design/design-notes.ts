import type { DesignNote } from '@design-studio/psd-io';
import { counted } from '../psd-library/library.js';

/** Something about the new layers that a person should know, and which layers it is about. */
export type NoteGroup = { text: string; layers: string[] };

const MERGED: Partial<Record<DesignNote['reason'], string>> = {
  mask: 'has a mask',
  clipping: 'has layers clipped to it',
  blend: 'uses a blend mode',
};
const OTHERS: Partial<Record<DesignNote['reason'], string>> = {
  'as-normal': 'Blend mode changed to Normal',
  unclipped: 'Not clipped to the layer below any more',
  adjustment: 'Adjustment layers that were left out',
};

/**
 * What to tell about layers that became something else in a design file. Layers that show nothing
 * and tiny differences at the edges of letters are not worth it.
 */
export function describeNotes(notes: readonly DesignNote[]): NoteGroup[] {
  const merged = notes.filter(({ reason }) => MERGED[reason]);
  const groups: NoteGroup[] = [];
  if (merged.length > 0)
    groups.push({
      text: 'Put together as one picture, because the editor cannot draw these effects yet',
      layers: merged.map(({ name, reason, layers, hidden, parts = [] }) => {
        const names = parts.length > 1 ? `: ${parts.join(', ')}` : '';
        const left = hidden > 0 ? `. ${counted(hidden, 'hidden layer')} left out` : '';
        return `${name} ${MERGED[reason]}. One picture of ${counted(layers, 'layer')}${names}${left}`;
      }),
    });
  for (const [reason, text] of Object.entries(OTHERS)) {
    const layers = notes.filter((note) => note.reason === reason).map(({ name }) => name);
    if (layers.length > 0) groups.push({ text, layers });
  }
  return groups;
}
