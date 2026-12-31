import { findPlain } from '../../ui/search-key.js';
import { comparable, oneLine } from './design-index.js';

/** A piece of a text around the words that were looked for. */
export type Excerpt = { before: string; hit: string; after: string };

/** Enough to see what the hit belongs to, while the hit itself stays inside of a narrow row. */
const BEFORE = 16;
const AFTER = 80;
const isMiddle = (character: string | undefined) =>
  character !== undefined && /[\p{M}\uDC00-\uDFFF]/u.test(character);

/** Nothing when the words are not in this text. */
export function excerptOf(text: string, query: string): Excerpt | undefined {
  const line = oneLine(text);
  const found = findPlain(line, comparable(query).trim());
  if (!found) return undefined;
  let from = Math.max(0, found.start - BEFORE);
  // A piece starts with a whole word if there is one, and never in the middle of a letter.
  const blank = from > 0 ? line.indexOf(' ', from - 1) : -1;
  if (blank >= 0 && blank < found.start) from = blank + 1;
  else while (from < found.start && isMiddle(line[from])) from += 1;
  let to = Math.min(line.length, found.end + AFTER);
  while (isMiddle(line[to])) to += 1;
  return {
    before: (from > 0 ? '…' : '') + line.slice(from, found.start),
    hit: line.slice(found.start, found.end),
    after: line.slice(found.end, to) + (to < line.length ? '…' : ''),
  };
}
