import { expect, it } from 'vitest';
import type { PsdFolderSummary } from './library.js';
import { inOrder, pathOf } from './tree.js';

const folder = (id: string, parentId: string | null, name = id): PsdFolderSummary => ({
  ...{ id, parentId, name, createdAt: '', role: 'editor' },
  ...{ count: 0, folderCount: 0, covers: [] },
});

it('lists every folder after the one it is in, by name', () => {
  const folders = [
    folder('deep', 'b2'),
    folder('b10', 'b', 'Part 10'),
    folder('b2', 'b', 'Part 2'),
    folder('b', null),
    folder('a', null),
  ];
  expect(inOrder(folders).map(({ id, depth }) => [id, depth])).toEqual([
    ['a', 0],
    ['b', 0],
    ['b2', 1],
    ['deep', 2],
    ['b10', 1],
  ]);
  expect(pathOf(folders[0]!, folders)).toBe('b / Part 2');
  expect(pathOf(folders[4]!, folders)).toBe('');
});

it('shows a folder at the top when the one around it is not in the list', () => {
  expect(inOrder([folder('a', 'unknown')])).toMatchObject([{ id: 'a', depth: 0 }]);
});
