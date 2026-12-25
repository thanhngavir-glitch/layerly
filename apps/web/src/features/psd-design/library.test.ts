import type { DesignNote } from '@design-studio/psd-io';
import { group, layer } from '@design-studio/psd-io/test-nodes';
import { describe, expect, it } from 'vitest';
import { describeNotes } from './design-notes.js';
import { libraryRows } from './library-rows.js';
import { designName } from './open-design.js';

const nodes = [
  layer('Nền'),
  group('Thưởng Đăng Nhập', [layer('icon'), layer('Nút Đóng', { visible: false })]),
  layer('Icon lớn'),
];
const namesOf = (rows: ReturnType<typeof libraryRows>) => rows.map(({ node }) => node.name);

describe('the list of layers in the library', () => {
  it('shows the front layer first and what is in open groups', () => {
    const [, popup] = nodes;
    expect(namesOf(libraryRows(nodes, new Set()))).toEqual(['Icon lớn', 'Thưởng Đăng Nhập', 'Nền']);
    const open = libraryRows(nodes, new Set([popup!.id]));
    expect(open.map(({ node, depth, isHidden }) => [node.name, depth, isHidden])).toEqual([
      ['Icon lớn', 0, false],
      ['Thưởng Đăng Nhập', 0, false],
      ['Nút Đóng', 1, true],
      ['icon', 1, false],
      ['Nền', 0, false],
    ]);
  });

  it('finds names in all groups, with or without accents and capitals', () => {
    const find = (query: string) => namesOf(libraryRows(nodes, new Set(), query));
    expect(find('ICON')).toEqual(['Icon lớn', 'icon']);
    expect(find('dang nhap')).toEqual(['Thưởng Đăng Nhập']);
    expect(find('nút đóng')).toEqual(['Nút Đóng']);
    expect(find('nothing')).toEqual([]);
    expect(libraryRows(nodes, new Set(), 'icon').map((row) => row.group)).toEqual([
      undefined,
      'Thưởng Đăng Nhập',
    ]);
  });
});

describe('what is told about layers that changed', () => {
  const note = (
    reason: DesignNote['reason'],
    name: string,
    layers = 1,
    hidden = 0,
    parts = [name],
  ) => ({ id: 1, reason, name, layers, hidden, parts });
  it('names every layer that became a part of a picture', () => {
    expect(
      describeNotes([
        note('mask', 'Popup', 5, 2),
        note('clipping', 'Frame', 3, 0, ['Shine', 'Avatar', 'Frame']),
        note('as-normal', 'Glow'),
        note('text-edges', 'Title'),
        note('empty', 'Nothing'),
      ]),
    ).toEqual([
      {
        text: 'Put together as one picture, because the editor cannot draw these effects yet',
        layers: [
          'Popup has a mask. One picture of 5 layers. 2 hidden layers left out',
          'Frame has layers clipped to it. One picture of 3 layers: Shine, Avatar, Frame',
        ],
      },
      { text: 'Blend mode changed to Normal', layers: ['Glow'] },
    ]);
    expect(describeNotes([note('text-edges', 'Title')])).toEqual([]);
  });

  it('leaves the ending out of the name of the design file', () => {
    expect(['Màn hình.psd', 'a.b.PSB', 'psd', '.psd'].map(designName)).toEqual([
      ...['Màn hình', 'a.b', 'psd', '.psd'],
    ]);
  });
});
