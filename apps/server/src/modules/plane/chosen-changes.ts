import type { PsdChange } from '@design-studio/psd-io';

/** Enough of a change to find it again in a list that is worked out later. */
export type ChosenChange = Pick<PsdChange, 'kind' | 'layer' | 'nodeId' | 'frame'>;

export const toChosen = ({ kind, layer, nodeId, frame }: PsdChange): ChosenChange => ({
  ...{ kind, layer, nodeId, frame },
});

/**
 * Where the chosen changes are in this list. It may be about another older version by now: then
 * some are gone, and what was new as a whole may only have changes in it.
 */
export function positionsOf(chosen: readonly ChosenChange[], changes: readonly PsdChange[]) {
  const found = new Set<number>();
  for (const { kind, layer, nodeId, frame } of chosen) {
    const alike = [...changes.keys()].filter(
      (at) => !found.has(at) && changes[at]!.kind === kind && changes[at]!.layer === layer,
    );
    // Layers can have the same name.
    const isSame = (at: number) =>
      changes[at]!.nodeId === nodeId && placeOf(changes[at]!.frame) === placeOf(frame);
    const at = alike.find(isSame) ?? alike[0];
    if (at !== undefined) found.add(at);
    else if (kind === 'added')
      changes.forEach((change, index) => {
        if (`${change.layer} / `.startsWith(`${layer} / `)) found.add(index);
      });
  }
  return [...found].sort((one, other) => one - other);
}

const placeOf = (frame: PsdChange['frame']) =>
  frame && [frame.x, frame.y, frame.width, frame.height].join(' ');
