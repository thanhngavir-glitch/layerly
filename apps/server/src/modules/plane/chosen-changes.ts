import type { PsdChange } from '@design-studio/psd-io';

/** Enough of a change to find it again in a list that is worked out later. */
export type ChosenChange = Pick<PsdChange, 'kind' | 'layer' | 'nodeId' | 'frame'>;

export const toChosen = ({ kind, layer, nodeId, frame }: PsdChange): ChosenChange => ({
  ...{ kind, layer, nodeId, frame },
});

/**
 * Where the changes that were chosen each time are in this list. It may be about other versions by
 * now: then some are gone, others are of another kind, and what was new as a whole may only have
 * changes in it.
 */
export function positionsOf(
  choices: readonly (readonly ChosenChange[])[],
  changes: readonly PsdChange[],
): number[] {
  const found = new Set(choices.flatMap((chosen) => positionsOfOne(chosen, changes)));
  return [...found].sort((one, other) => one - other);
}

function positionsOfOne(chosen: readonly ChosenChange[], changes: readonly PsdChange[]) {
  const found = new Set<number>();
  for (const { kind, layer, nodeId, frame } of chosen) {
    const named = [...changes.keys()].filter((at) => changes[at]!.layer === layer);
    const alike = named.filter((at) => !found.has(at) && changes[at]!.kind === kind);
    // Layers can have the same name.
    const isThere = (at: number) => placeOf(changes[at]!.frame) === placeOf(frame);
    const at =
      alike.find((at) => changes[at]!.nodeId === nodeId && isThere(at)) ??
      alike.find(isThere) ??
      alike[0];
    if (at !== undefined) found.add(at);
    else if (kind === 'added')
      changes.forEach((change, index) => {
        if (`${change.layer} / `.startsWith(`${layer} / `)) found.add(index);
      });
    // Rather one too many than one that nobody hears of.
    else for (const index of named) found.add(index);
  }
  return [...found];
}

const placeOf = (frame: PsdChange['frame']) =>
  frame && [frame.x, frame.y, frame.width, frame.height].join(' ');
