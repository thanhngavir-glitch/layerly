import type { OverlayItem } from '@design-studio/renderer-api';
import type { Gesture, PointerInput } from './gestures.js';
import type { KeyInput } from './keyboard.js';
import type { ToolId } from './tools.js';

/**
 * A way of working on the canvas that takes over from selecting and moving layers, such as typing
 * in a text. The controller runs one at a time.
 */
export interface CanvasMode {
  readonly kind: 'text' | 'vector';
  /** The layer that is being edited. */
  readonly nodeId: string;
  /** Returns nothing when the press is meant for something else, which ends the mode. */
  pointerDown(input: PointerInput): Gesture | undefined;
  /** The cursor over a point, or nothing when a press there would end the mode. */
  cursorAt(input: PointerInput): string | undefined;
  /** Returns whether the key was used. Other keys do what they always do. */
  keyDown?(event: KeyInput): boolean;
  /** Returns whether the tool works inside the layer. Any other one but Move ends the mode. */
  setTool?(tool: ToolId): boolean;
  overlay(): OverlayItem[];
  /** Leaves the current state one step at a time. Returns false when the mode should end. */
  escape?(): boolean;
  /** Finishes the running undo step, before something else changes the document. */
  settle(): void;
  /** The document changed. */
  refresh?(): void;
  end(): void;
}
