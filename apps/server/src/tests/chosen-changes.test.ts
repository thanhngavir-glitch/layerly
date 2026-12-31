import type { PsdChange } from '@design-studio/psd-io';
import { describe, expect, it } from 'vitest';
import { positionsOf, toChosen } from '../modules/plane/chosen-changes.js';

const change = (kind: PsdChange['kind'], layer: string, nodeId?: number, x = 0): PsdChange => ({
  ...{ kind, layer, detail: '', frame: { x, y: 0, width: 10, height: 10 } },
  ...(nodeId !== undefined && { nodeId }),
});
const positions = (chosen: PsdChange[], changes: PsdChange[]) =>
  positionsOf([JSON.parse(JSON.stringify(chosen.map(toChosen)))], changes);

describe('finding chosen changes again', () => {
  it('tells layers with the same name apart, also when they are gone', () => {
    const list = [
      ...[change('picture', 'Popup / Icon', 4), change('picture', 'Popup / Icon', 5)],
      ...[change('removed', 'Old', undefined, 0), change('removed', 'Old', undefined, 50)],
    ];
    expect(positions([list[1]!, list[3]!], list)).toEqual([1, 3]);
    expect(positions(list, list)).toEqual([0, 1, 2, 3]);
  });

  it('goes by the place when layers with the same name have other numbers since', () => {
    const list = [change('picture', 'Icon', 4, 0), change('picture', 'Icon', 5, 50)];
    const now = [change('picture', 'Icon', 5, 0), change('picture', 'Icon', 6, 50)];
    expect(positions([list[1]!], now)).toEqual([1]);
  });

  it('works after some of them were replaced, and after something has moved since', () => {
    const [button, icon] = [change('picture', 'Button', 1), change('picture', 'Icon', 2)];
    const old = change('removed', 'Old', undefined, 10);
    const now = [icon, { ...old, frame: { ...old.frame!, x: 30 } }];
    expect(positions([button, old], now)).toEqual([1]);
    expect(positions([button], [change('moved', 'Button', 1)])).toEqual([0]);
    expect(positions([button], [icon])).toEqual([]);
  });

  it('takes a change in something that was new as a whole for a part of it', () => {
    const list = [change('picture', 'Popup 2 / Icon', 8), change('picture', 'Popup / Icon', 3)];
    expect(positions([change('added', 'Popup', 2)], list)).toEqual([1]);
    expect(positions([change('added', 'Popup / Icon', 3)], list)).toEqual([1]);
  });
});
