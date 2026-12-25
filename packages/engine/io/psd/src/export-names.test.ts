import { describe, expect, it } from 'vitest';
import { safeFileName, UniqueNames } from './export-names.js';

describe('file names from layer names', () => {
  it('keeps Vietnamese letters, in one form', () => {
    expect(safeFileName('Nút Đăng nhập – Ưu đãi')).toBe('Nút Đăng nhập – Ưu đãi');
    expect(safeFileName('Thưởng'.normalize('NFD'))).toBe('Thưởng'.normalize('NFC'));
  });

  it('removes what file systems do not accept', () => {
    expect(safeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('a b c d e f g h i j');
    expect(safeFileName('Hai\r\ndòng\u0003 \u200bchữ')).toBe('Hai dòng chữ');
  });

  it('never climbs out of the folder it is written to', () => {
    expect(safeFileName('../../etc/passwd')).toBe('etc passwd');
    expect(safeFileName('..')).toBe('Layer');
  });

  it('has a name for layers without one', () => {
    for (const name of ['', '   ', '???', '. .']) expect(safeFileName(name)).toBe('Layer');
    expect(safeFileName('', 'Group')).toBe('Group');
  });

  it('avoids names and endings that Windows changes', () => {
    expect(safeFileName('icon. ')).toBe('icon');
    expect(safeFileName('con')).toBe('con layer');
    expect(safeFileName('AUX.old')).toBe('AUX old layer');
    expect(safeFileName('console')).toBe('console');
  });

  it('shortens long names without cutting a letter in half', () => {
    const name = safeFileName('Ệ'.repeat(200));
    expect(name).toBe('Ệ'.repeat(60));
    expect(safeFileName('😀'.repeat(100))).toBe('😀'.repeat(45));
  });
});

describe('repeated names', () => {
  it('counts up, and does not trust capital letters to tell names apart', () => {
    const names = new UniqueNames();
    expect(['icon', 'Icon', 'icon', 'other'].map((name) => names.take(name))).toEqual([
      'icon',
      'Icon 2',
      'icon 3',
      'other',
    ]);
  });

  it('does not hand out a number that a layer already has as its name', () => {
    const names = new UniqueNames();
    expect(['icon', 'icon 2', 'icon'].map((name) => names.take(name))).toEqual([
      'icon',
      'icon 2',
      'icon 3',
    ]);
  });

  it('counts each folder on its own', () => {
    const names = new UniqueNames();
    expect(names.take('icon', 'A')).toBe('A/icon');
    expect(names.take('icon', 'B')).toBe('B/icon');
    expect(names.take('icon', 'A')).toBe('A/icon 2');
  });
});
