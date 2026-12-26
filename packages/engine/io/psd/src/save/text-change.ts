import { PsdError } from '../limits.js';

/** The part of a text that is different: `removed` characters at `at` became `added` ones. */
export type Change = { at: number; removed: number; added: number };

export function changeBetween(before: string, after: string): Change {
  const most = Math.min(before.length, after.length);
  let at = 0;
  while (at < most && before[at] === after[at]) at += 1;
  let same = 0;
  while (same < most - at && before.at(-1 - same) === after.at(-1 - same)) same += 1;
  return { at, removed: before.length - at - same, added: after.length - at - same };
}

export const runAt = (lengths: readonly number[], place: number): number => {
  let end = 0;
  const found = lengths.findIndex((length) => (end += length) > place);
  return found < 0 ? lengths.length - 1 : found;
};

/** Where a character was before the change. New ones take the place of what they replace. */
export const placeBefore = (place: number, { at, removed, added }: Change): number => {
  if (place < at) return place;
  return place < at + added ? Math.max(0, removed > 0 ? at : at - 1) : place - added + removed;
};

function keepRuns(
  lengths: readonly number[],
  { at, removed, added }: Change,
): { from: number; length: number }[] {
  const grown = runAt(lengths, placeBefore(at, { at, removed, added: Math.max(1, added) }));
  let start = 0;
  return lengths.flatMap((length, from) => {
    const end = start + length;
    const lost = Math.max(0, Math.min(end, at + removed) - Math.max(start, at));
    start = end;
    const left = length - lost + (from === grown ? added : 0);
    return left > 0 ? [{ from, length: left }] : [];
  });
}

export function paragraphStarts(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length - 1; index += 1)
    if (text[index] === '\r') starts.push(index + 1);
  return starts;
}

/**
 * The runs after a change: which of the old styles they have, and for how many characters.
 * `wanted` says for each old style how much of the new text has it, without the return.
 */
export function runsAfter(
  lengths: readonly number[],
  change: Change,
  wanted?: readonly number[],
): { from: number; length: number }[] {
  if (!wanted) return keepRuns(lengths, change);
  const total = sum(lengths) + change.added - change.removed;
  const isValid = wanted.every((length) => Number.isInteger(length) && length >= 0);
  if (!isValid || wanted.length !== lengths.length || sum(wanted) !== total - 1)
    throw new PsdError('The styles of the text do not fit its characters');
  const last = wanted.reduce((found, length, from) => (length > 0 ? from : found), 0);
  // The return at the end looks like what stands before it.
  return wanted
    .map((length, from) => ({ from, length: length + (from === last ? 1 : 0) }))
    .filter(({ length }) => length > 0);
}

const sum = (lengths: readonly number[]) => lengths.reduce((all, length) => all + length, 0);
