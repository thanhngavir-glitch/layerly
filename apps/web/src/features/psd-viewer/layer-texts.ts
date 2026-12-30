import { Signal } from '@design-studio/editor-engine';
import type { PsdNode, PsdTexts } from '@design-studio/psd-io';
import { api, errorMessage } from '../../app/api.js';
import { inReadingOrder } from '../../editor/layer-words.js';
import { copyText, copyTextLater, textsCopied } from '../../ui/copy-text.js';
import { showToast } from '../../ui/Toast.js';
import { fileUrl, type PsdFile } from '../psd-library/library.js';
import type { PsdViewer } from './viewer.js';

export const NO_WORDS = 'This layer has no readable words.';

/** The words of the text layers of one file. They are read from the PSD when somebody wants them. */
export class LayerTexts {
  readonly words = new Signal<PsdTexts | undefined>(undefined);
  readonly failure = new Signal<string | undefined>(undefined);
  private loading?: Promise<PsdTexts>;

  constructor(private readonly file: Pick<PsdFile, 'id' | 'hash'>) {}

  /** Asks the server once. After a failure, the next call tries again. */
  load(): Promise<PsdTexts> {
    this.loading ??= this.read();
    return this.loading;
  }

  private async read(): Promise<PsdTexts> {
    this.failure.publish(undefined);
    try {
      const words = await api<PsdTexts>(fileUrl(this.file, 'texts'));
      this.words.publish(words);
      return words;
    } catch (error) {
      this.loading = undefined;
      this.failure.publish(errorMessage(error));
      throw error;
    }
  }
}

/** The text layers among these layers and in these groups, in reading order. */
export function textLayersIn(viewer: PsdViewer, ids: Iterable<number>): PsdNode[] {
  const inside = (node: PsdNode): PsdNode[] => {
    if (node.kind === 'text') return [node];
    return inOrder((node.children ?? []).filter(viewer.isVisible).flatMap(inside));
  };
  const chosen = [...ids].map((id) => viewer.node(id)).filter((node) => node !== undefined);
  return [...new Set(inOrder(chosen).flatMap(inside))];
}

const inOrder = (nodes: readonly PsdNode[]) =>
  inReadingOrder(nodes.map((node) => ({ node, bounds: node.frame }))).map(({ node }) => node);

/** Copies what the selected text layers say. Returns false when there is no text layer. */
export function copyWords(viewer: PsdViewer, texts: LayerTexts): boolean {
  const layers = textLayersIn(viewer, viewer.selection.value.ids);
  if (layers.length === 0) return false;
  const wordsOf = (all: PsdTexts) =>
    layers.map(({ id }) => all[id] ?? '').filter((one) => one.trim());
  const nothing = layers.length === 1 ? NO_WORDS : 'These layers have no readable words.';
  const known = texts.words.value;
  if (known) {
    const words = wordsOf(known);
    if (words.length === 0) showToast(nothing);
    else void copyText(words.join('\n'), { done: textsCopied(words.length) });
    return true;
  }
  let count = 0;
  let isEmpty = false;
  const wanted = texts.load().then((all) => {
    const words = wordsOf(all);
    count = words.length;
    isEmpty = count === 0;
    // Rejecting leaves what was copied before on the clipboard.
    if (isEmpty) throw new Error(nothing);
    return words.join('\n');
  });
  copyTextLater(wanted, () => ({ done: textsCopied(count) })).catch((error) =>
    showToast(isEmpty ? nothing : errorMessage(error)),
  );
  return true;
}
