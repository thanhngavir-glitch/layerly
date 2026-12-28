import { Signal } from '@design-studio/editor-engine';
import type { PsdNode } from '@design-studio/psd-io';
import { expect, it } from 'vitest';
import { Arrangement, type Selection } from './arrangement.js';
import { StepOrder } from './step-order.js';

const node: PsdNode = {
  ...{ id: 1, name: 'a', kind: 'pixel', visible: true, opacity: 1, blend: 'normal' },
  ...{ clipped: false, frame: { x: 0, y: 0, width: 1, height: 1 }, warnings: [] },
};
const newPart = () => new Arrangement([node], new Signal<Selection>({ ids: new Set() }), () => 0);
const isOn = (part: Arrangement) => part.isVisible(node);

it('takes steps back in their order, wherever they were made', () => {
  const [a, b] = [newPart(), newPart()];
  const order = new StepOrder([a, b]);
  a.setVisible([1], false);
  b.setVisible([1], false);
  a.setVisible([1], true);
  order.undo();
  expect([isOn(a), isOn(b)]).toEqual([false, false]);
  order.undo();
  expect([isOn(a), isOn(b)]).toEqual([false, true]);
  order.redo();
  expect([isOn(a), isOn(b)]).toEqual([false, false]);
  order.undo();
  order.undo();
  expect([isOn(a), isOn(b), order.canUndo, order.canRedo]).toEqual([true, true, false, true]);
  // Something new makes it impossible to repeat what was taken back, also in the other part.
  b.setVisible([1], false);
  expect(order.canRedo).toBe(false);
});
