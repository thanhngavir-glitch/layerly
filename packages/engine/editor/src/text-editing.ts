import { isInsideInstance, type ChangeEvent, type TextDelta } from '@design-studio/document';
import {
  applyMatrix,
  invertMatrix,
  multiplyMatrix,
  rectCorners,
  type Point,
} from '@design-studio/geometry';
import type { OverlayItem, TextBlock, TextShaper } from '@design-studio/renderer-api';
import { textBlock } from '@design-studio/scene';
import type { CanvasMode } from './canvas-mode.js';
import type { EditorController } from './controller.js';
import type { Gesture, PointerInput } from './gestures.js';
import { toScreen } from './overlay.js';
import { Signal } from './signal.js';

/** Positions count UTF-16 units. `focus` is the end that moves. */
export type TextSelection = { anchor: number; focus: number };

const words = new Intl.Segmenter(undefined, { granularity: 'word' });
/** Typing after a pause this long is a new undo step. */
const PAUSE_MS = 800;
const NAME_LENGTH = 40;

/** Typing in a text layer. The browser's text field owns the keys; this owns caret and layout. */
export class TextEditing implements CanvasMode {
  readonly kind = 'text';
  readonly selection = new Signal<TextSelection>({ anchor: 0, focus: 0 });
  /** Turned off and on by the app to make the caret blink. */
  isCaretVisible = true;
  /** Puts the keyboard focus back into the text. Set by the app. */
  focus?: () => void;
  /** An input method is composing, during which an undo step must not end. */
  isComposing = false;
  private pause?: ReturnType<typeof setTimeout>;
  /** Where the caret wants to be when it moves up and down through shorter lines. */
  private column?: number;
  private isTyping = false;
  private hasTyped = false;
  private readonly isNamedAfterText: boolean;
  private readonly stop: () => void;

  constructor(
    private readonly controller: EditorController,
    private readonly shaper: TextShaper,
    readonly nodeId: string,
    private isNew = false,
  ) {
    this.stop = controller.store.onChange((event) => this.follow(event));
    const name = controller.scene.getNode(nodeId)?.name ?? '';
    this.isNamedAfterText = GIVEN_NAME.test(name) || name === nameFor(this.text);
  }

  get text(): string {
    if (!isInsideInstance(this.nodeId))
      return this.controller.store.getProperty<string>(this.nodeId, 'characters') ?? '';
    this.controller.refresh();
    return this.controller.scene.getNode(this.nodeId)?.properties.characters ?? '';
  }

  /** The selected characters, first to last. */
  get range(): { start: number; end: number } {
    const { anchor, focus } = this.selection.value;
    return { start: Math.min(anchor, focus), end: Math.max(anchor, focus) };
  }

  select(anchor: number, focus = anchor): void {
    const { length } = this.text;
    const next = { anchor: limit(anchor, length), focus: limit(focus, length) };
    const { value } = this.selection;
    this.isCaretVisible = true;
    this.controller.invalidate();
    if (next.anchor === value.anchor && next.focus === value.focus) return;
    this.column = undefined;
    if (!this.isTyping) this.settle();
    this.selection.publish(next);
  }

  selectAll(): void {
    this.select(0, this.text.length);
  }

  /** Replaces characters and puts the caret behind them, or where the text field has it. */
  replace(start: number, end: number, value: string, caret = start + value.length): void {
    const { commands } = this.controller;
    this.isTyping = true;
    commands.beginGesture();
    commands.typeText(this.nodeId, start, end, value);
    this.select(caret);
    this.isTyping = false;
    this.hasTyped = true;
    clearTimeout(this.pause);
    this.pause = setTimeout(() => this.settle(), PAUSE_MS);
  }

  /** Moves to the line above or below, keeping the column. */
  moveToLine(direction: 1 | -1, extend: boolean): void {
    const block = this.block();
    if (!block) return;
    const { focus, anchor } = this.selection.value;
    const caret = this.shaper.caret(block, focus);
    const column = this.column ?? caret.x;
    const lines = this.shaper.lines(block);
    const isEdge = direction < 0 ? caret.top <= lines[0]!.top : caret.bottom >= lines.at(-1)!.bottom;
    const y = direction < 0 ? caret.top - 1 : caret.bottom + 1;
    const target = isEdge
      ? direction < 0
        ? 0
        : block.text.length
      : this.shaper.indexAt(block, { x: column, y });
    this.select(extend ? anchor : target, target);
    this.column = column;
  }

  /** Moves to the start or end of the line as it is shown, or of the whole text. */
  moveToEdge(edge: 'start' | 'end', extend: boolean, ofText = false): void {
    const block = this.block();
    if (!block) return;
    const { focus, anchor } = this.selection.value;
    const line = this.shaper
      .lines(block)
      .reverse()
      .find(({ start }) => start <= focus);
    const target = ofText
      ? edge === 'start'
        ? 0
        : block.text.length
      : (line?.[edge] ?? 0);
    this.select(extend ? anchor : target, target);
  }

  /** The place of the caret on the screen, for the text field that receives the keys. */
  caretOnScreen(): { x: number; y: number; height: number } | undefined {
    const block = this.block();
    if (!block) return undefined;
    const { x, top, bottom } = this.shaper.caret(block, this.selection.value.focus);
    const matrix = this.toScreen();
    const [from, to] = [applyMatrix(matrix, { x, y: top }), applyMatrix(matrix, { x, y: bottom })];
    return { ...from, height: Math.hypot(to.x - from.x, to.y - from.y) };
  }

  pointerDown(input: PointerInput): Gesture | undefined {
    const index = this.indexAt(input);
    if (index === undefined) return undefined;
    const { clicks = 1, shift } = input;
    this.settle();
    if (clicks > 1) {
      const [start, end] = clicks === 2 ? wordAt(this.text, index) : paragraphAt(this.text, index);
      this.select(start, end);
    } else this.select(shift ? this.selection.value.anchor : index, index);
    const { anchor, focus } = this.selection.value;
    return {
      cursor: 'text',
      move: (at) => {
        const to = this.indexAt(at, true)!;
        if (clicks < 2) return this.select(anchor, to);
        // Dragging after a double click keeps whole words selected.
        const [start, end] = clicks === 2 ? wordAt(this.text, to) : paragraphAt(this.text, to);
        this.select(...((start < anchor ? [focus, start] : [anchor, end]) as [number, number]));
      },
    };
  }

  cursorAt(input: PointerInput): string | undefined {
    return this.indexAt(input) === undefined ? undefined : 'text';
  }

  settle(): void {
    if (this.isComposing) return;
    clearTimeout(this.pause);
    // An empty new text and the first words typed into it are one step.
    if (this.isNew && this.text === '') return;
    this.isNew = false;
    if (this.hasTyped && this.isNamedAfterText)
      this.controller.commands.rename(this.nodeId, nameFor(this.text));
    this.hasTyped = false;
    this.controller.commands.endGesture();
  }

  end(): void {
    clearTimeout(this.pause);
    this.isComposing = false;
    this.stop();
    const { commands, store } = this.controller;
    const isInside = isInsideInstance(this.nodeId);
    if (!isInside && !store.getNode(this.nodeId, false)) return commands.endGesture();
    if (this.text === '' && !isInside) {
      if (this.isNew) return commands.cancelGesture();
      commands.endGesture();
      return commands.delete([this.nodeId]);
    }
    this.settle();
  }

  overlay(): OverlayItem[] {
    const { palette, scene } = this.controller;
    const block = this.block();
    const node = scene.getNode(this.nodeId);
    if (!block || !node) return [];
    const matrix = this.toScreen();
    const [r, g, b] = palette.selection;
    const items: OverlayItem[] = [
      {
        kind: 'outline',
        points: rectCorners(node.box).map((corner) => applyMatrix(matrix, corner)),
        color: palette.selection,
      },
    ];
    const { start, end } = this.range;
    for (const rect of this.shaper.selection(block, start, end))
      items.push({
        kind: 'outline',
        points: rectCorners(rect).map((corner) => applyMatrix(matrix, corner)),
        color: [r, g, b, 0],
        fill: [r, g, b, 0.3],
      });
    if (start === end && this.isCaretVisible) {
      const { x, top, bottom } = this.shaper.caret(block, start);
      items.push({
        kind: 'outline',
        points: [applyMatrix(matrix, { x, y: top }), applyMatrix(matrix, { x, y: bottom })],
        closed: false,
        color: palette.selection,
        width: 2,
      });
    }
    return items;
  }

  /** The text of an instance is replaced as a whole, so the caret can only stay inside of it. */
  refresh(): void {
    if (!isInsideInstance(this.nodeId) || this.isTyping) return;
    const { length } = this.text;
    const { anchor, focus } = this.selection.value;
    if (Math.max(anchor, focus) > length)
      this.selection.publish({ anchor: limit(anchor, length), focus: limit(focus, length) });
  }

  /** Keeps the selection on the same characters when someone else or undo changes the text. */
  private follow({ nodeId, key, delta, origin }: ChangeEvent): void {
    if (nodeId !== this.nodeId || key !== 'characters' || !delta || this.isTyping) return;
    const { anchor, focus } = this.selection.value;
    // What someone else types at the caret goes behind it; what undo brings back goes in front.
    const pushes = origin !== 'remote';
    this.selection.publish({
      anchor: moved(anchor, delta, pushes),
      focus: moved(focus, delta, pushes),
    });
  }

  private block(): TextBlock | undefined {
    this.controller.refresh();
    const node = this.controller.scene.getNode(this.nodeId);
    return node && textBlock(node.properties);
  }

  private toScreen() {
    const { transform } = this.controller.scene.getNode(this.nodeId)!;
    return multiplyMatrix(toScreen(this.controller), transform);
  }

  /** Nothing when the point is outside of the text, unless `always` is set. */
  private indexAt(screen: Point, always = false): number | undefined {
    const block = this.block();
    const node = this.controller.scene.getNode(this.nodeId);
    if (!block || !node) return undefined;
    const point = applyMatrix(invertMatrix(this.toScreen()), screen);
    const spare = 4 / this.controller.camera.value.zoom;
    const { height } = this.shaper.measure(block);
    const isInside =
      point.x >= -spare &&
      point.y >= -spare &&
      point.x <= node.box.width + spare &&
      point.y <= Math.max(node.box.height, height) + spare;
    return isInside || always ? this.shaper.indexAt(block, point) : undefined;
  }
}

function limit(value: number, length: number): number {
  return Math.max(0, Math.min(length, value));
}

export function wordAt(text: string, index: number): [number, number] {
  const word = words.segment(text).containing(Math.min(index, text.length - 1));
  return word ? [word.index, word.index + word.segment.length] : [0, 0];
}

function paragraphAt(text: string, index: number): [number, number] {
  const end = text.indexOf('\n', index);
  return [text.lastIndexOf('\n', index - 1) + 1, end < 0 ? text.length : end];
}

/** Where a position in the old text is in the new one. */
function moved(position: number, delta: TextDelta, pushes: boolean): number {
  let [at, result] = [0, position];
  for (const { retain = 0, insert = '', delete: removed = 0 } of delta) {
    if (at > result) break;
    if (insert) {
      if (at < result || (at === result && pushes)) result += insert.length;
      at += insert.length;
    } else if (removed) result -= Math.max(0, Math.min(removed, result - at));
    else at += retain;
  }
  return result;
}

const GIVEN_NAME = /^Text( \d+)?$/;

/** A text is called by its first line until someone gives it another name. */
function nameFor(text: string): string {
  const line = text.trim().split('\n')[0]!.trim();
  const short = [...line].slice(0, NAME_LENGTH).join('').trimEnd();
  return short.length < line.length ? `${short}…` : short || 'Text';
}
