import { describe, expect, it } from 'vitest';
import type { PsdNode } from '@design-studio/psd-io';
import { addSetting, changeSetting } from '../../ui/export-settings/index.js';
import { baseName, estimateBytes, planExport, targetsOf } from './export-plan.js';
import { group, layer } from '@design-studio/psd-io/test-nodes';

const one = addSetting([]);
const two = addSetting(one);
const everything = (nodes: PsdNode[]): Set<number> =>
  new Set(nodes.flatMap((node) => [node.id, ...everything(node.children ?? [])]));
const paths = (nodes: PsdNode[], settings = one, keepsFolders = false) =>
  planExport(targetsOf(nodes, everything(nodes)), settings, {
    fileName: 'Banner.psd',
    keepsFolders,
  }).flatMap(({ files }) => files.map(({ path }) => path));

describe('the names of exported files', () => {
  it('takes them from the layers, with the size behind them', () => {
    expect(paths([layer('Nút Đóng')], two)).toEqual(['Nút Đóng.png', 'Nút Đóng@2x.png']);
  });

  it('leaves out what file systems do not accept', () => {
    expect(paths([layer('a/b\\c:d*e?f"g<h>i|j')])).toEqual(['a b c d e f g h i j.png']);
    expect(paths([layer(' .. ')])).toEqual(['Layer.png']);
    expect(paths([layer('../../secret')])).toEqual(['secret.png']);
    const nasty = changeSetting(one, 1, { suffix: '/../x' });
    expect(paths([layer('icon')], nasty)).toEqual(['icon .. x.png']);
  });

  it('numbers layers with the same name the same way in every size', () => {
    expect(paths([layer('icon'), layer('Icon')], two)).toEqual([
      'Icon.png',
      'Icon@2x.png',
      'icon 2.png',
      'icon 2@2x.png',
    ]);
  });

  it('never gives two files one name', () => {
    const clashing = paths([layer('icon'), layer('icon@2x')], two);
    expect(new Set(clashing).size).toBe(4);
    const same = changeSetting(two, 2, { suffix: '' });
    expect(new Set(paths([layer('icon')], same)).size).toBe(2);
    const formats = changeSetting(same, 2, { format: 'jpg' });
    expect(paths([layer('icon')], formats)).toEqual(['icon.png', 'icon.jpg']);
  });

  it('can keep the groups as folders', () => {
    const nodes = [
      group('Popup', [layer('icon'), group('Row', [layer('icon')])]),
      group('Popup', [layer('icon')]),
    ];
    expect(paths(nodes, one, true)).toEqual([
      'Popup.png',
      'Popup/icon.png',
      'Popup 2.png',
      'Popup 2/Row.png',
      'Popup 2/Row/icon.png',
      'Popup 2/icon.png',
    ]);
    expect(paths(nodes)).toEqual([
      'Popup.png',
      'icon.png',
      'Popup 2.png',
      'Row.png',
      'icon 2.png',
      'icon 3.png',
    ]);
  });

  it('names an area after the file', () => {
    const area = { x: 0, y: 0, width: 300, height: 200 };
    const [plan] = planExport([{ kind: 'area', area }], two, { fileName: 'Màn chờ.psd' });
    expect(plan!.files.map(({ path }) => path)).toEqual([
      'Màn chờ 300x200.png',
      'Màn chờ 300x200@2x.png',
    ]);
    expect(baseName('Banner.v2.PSB')).toBe('Banner.v2');
    const [all] = planExport([{ kind: 'canvas', area }], two, { fileName: 'Màn chờ.psd' });
    expect(all!.files.map(({ path }) => path)).toEqual(['Màn chờ.png', 'Màn chờ@2x.png']);
  });
});

describe('the size of an export', () => {
  it('grows with the area of the pictures and leaves out hidden layers', () => {
    const nodes = [group('panel', [layer('a'), layer('b', { visible: false })])];
    const isVisible = (node: PsdNode) => node.visible;
    const document = { width: 100, height: 100 };
    const targets = targetsOf(nodes, new Set([nodes[0]!.id]));
    const plan = planExport(targets, two, { fileName: 'x.psd' });
    expect(estimateBytes(plan, nodes, document, isVisible)).toBe(100 + 400);
    const area = { x: 0, y: 0, width: 50, height: 100 };
    const part = planExport([{ kind: 'area', area }], one, { fileName: 'x.psd' });
    expect(estimateBytes(part, nodes, document, isVisible)).toBe(50);
    const canvas = { x: 0, y: 0, ...document };
    const whole = planExport([{ kind: 'canvas', area: canvas }], one, { fileName: 'x.psd' });
    expect(estimateBytes(whole, nodes, document, isVisible)).toBe(100);
  });
});
