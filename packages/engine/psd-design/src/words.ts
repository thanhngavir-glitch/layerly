import type { DocumentStore, NodeProperties } from '@design-studio/document';
import {
  identityMatrix,
  invertMatrix,
  multiplyMatrix,
  scaleMatrix,
  translateMatrix,
  type Rect,
} from '@design-studio/geometry';
import { placementFor } from '@design-studio/scene';
import type { Baseline, PsdEntry } from './baseline.js';
import { pictureFill } from './draft.js';
import { changeFrom, matrixIn, pictureMatrix } from './geometry.js';

/** What a layer of the design file stands for in the PSD, also when it is a copy. */
export function entryOf(
  store: DocumentStore,
  { entries }: Baseline,
  node: string,
): PsdEntry | undefined {
  const link = store.getProperty<NodeProperties['psdLayer']>(node, 'psdLayer');
  return (
    entries.find((entry) => entry.node === node) ??
    (link && entries.find((entry) => entry.link === link.id))
  );
}

/** What the texts of a layer say now, by the names they have in the design file. */
export function wordsOf(store: DocumentStore, entry: PsdEntry, node: string) {
  const { texts } = store.getProperty<NodeProperties['psdLayer']>(node, 'psdLayer') ?? {};
  return Object.fromEntries(entry.texts.map(({ key, text }) => [key, texts?.[key] ?? text]));
}

export type NewWords = {
  words: Record<string, string>;
  /** The picture that says it. */
  hash: string;
  box: Rect;
  /** Names the version of the PSD that the picture was made of. */
  from: string;
};

/**
 * What has to be written into a layer so that it shows other words at the place where it is now,
 * as large and as turned as it is. Nothing when it belongs to an earlier version of the PSD.
 */
export function withNewWords(
  store: DocumentStore,
  { frame }: Baseline,
  entry: PsdEntry,
  node: string,
  { words, hash, box, from }: NewWords,
): Partial<NodeProperties> | undefined {
  const { properties, parentId } = store.getNode(node, false)!;
  const { bounds, transform, psdLayer, name } = properties;
  const [before, after] = [psdLayer && entry.moved[psdLayer.from], entry.moved[from]];
  if (!before || !after) return undefined;
  const now = pictureMatrix(matrixIn(store, frame, node), bounds, psdLayer!.box);
  const place = multiplyMatrix(
    multiplyMatrix(changeFrom(before, now), after),
    translateMatrix(box.x, box.y),
  );
  const [wide, high] = [Math.hypot(place[0], place[1]), Math.hypot(place[2], place[3])];
  const around = parentId ? matrixIn(store, frame, parentId) : identityMatrix();
  const local = multiplyMatrix(
    invertMatrix(around),
    multiplyMatrix(place, scaleMatrix(1 / wide, 1 / high)),
  );
  const size = { ...bounds, width: box.width * wide, height: box.height * high };
  const [only, ...others] = entry.texts;
  const said = only && others.length === 0 ? wordsOf(store, entry, node)[only.key]! : undefined;
  // Photoshop names texts after what they say, until somebody gives them another name.
  const isNamedAfter = said !== undefined && inOneLine(said) === inOneLine(name);
  return {
    ...placementFor(local, { bounds: size, transform }),
    fills: [pictureFill(hash)],
    psdLayer: { id: psdLayer!.id, from, box, texts: words },
    ...(isNamedAfter && { name: inOneLine(words[only!.key]!) || name }),
  };
}

/** Photoshop has two kinds of line breaks, and people only see one. */
const SOFT_BREAK = /\u0003/g;
const inOneLine = (text: string) => text.replace(/[\u0003\r\n]+/g, ' ').trim();

export const showBreaks = (text: string): string => text.replace(SOFT_BREAK, '\n');

/** Takes over what somebody typed, with the breaks that were there before as they were. */
export function keepBreaks(before: string, typed: string): string {
  const shown = showBreaks(before);
  const most = Math.min(shown.length, typed.length);
  let start = 0;
  while (start < most && shown[start] === typed[start]) start += 1;
  let end = 0;
  while (end < most - start && shown.at(-1 - end) === typed.at(-1 - end)) end += 1;
  return (
    before.slice(0, start) +
    typed.slice(start, typed.length - end) +
    before.slice(before.length - end)
  );
}
