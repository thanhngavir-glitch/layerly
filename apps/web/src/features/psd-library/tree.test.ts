import { expect, it } from 'vitest';
import type { PsdFile, PsdFolderSummary } from './library.js';
import { findInLibrary, inOrder, pathOf } from './tree.js';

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

it('finds folders and files at every depth, however accents and capitals are typed', () => {
  const file = (name: string, projectId: string) => ({ id: name, name, projectId }) as PsdFile;
  const whole = {
    folders: [
      folder('top', null, 'Popup'),
      folder('guild', 'top', 'Bang hội'.normalize('NFD')),
      folder('deep', 'guild', 'BANG HỘI cũ'),
      folder('other', null, 'Đấu trường'),
    ],
    files: [
      file('a bang hội.psd', 'other'),
      file('Bang Hội.psd'.normalize('NFD'), 'deep'),
      file('bang hội.psd', 'top'),
      file('Đua top.psd', 'other'),
    ],
  };
  const find = (query: string, from?: string) => {
    const { folders, files } = findInLibrary(whole, query, from);
    return [folders.map(({ id }) => id), files.map(({ name }) => name.normalize('NFC'))];
  };
  const everywhere = ['a bang hội.psd', 'Bang Hội.psd', 'bang hội.psd'];
  for (const query of ['bang hoi', ' BANG HỘI ', 'bang hội'.normalize('NFD')]) {
    const [folders, files] = find(query);
    expect(folders).toEqual(['guild', 'deep']);
    expect(files!.sort()).toEqual(everywhere.sort());
  }
  expect(find('dau')).toEqual([['other'], []]);
  expect(find('đua')).toEqual([[], ['Đua top.psd']]);
  expect(find('nothing')).toEqual([[], []]);
  // What is right in the folder is on its page already, and what lies deeper in it comes first.
  expect(find('bang hoi', 'top')).toEqual([['deep'], ['Bang Hội.psd', 'a bang hội.psd']]);
  expect(find('bang hoi', 'guild')).toEqual([
    [],
    ['Bang Hội.psd', 'a bang hội.psd', 'bang hội.psd'],
  ]);
});
