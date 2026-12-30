import { describe, expect, it } from 'vitest';
import { findPlain, plainText, searchKey } from './search-key.js';

const cut = (text: string, query: string) => {
  const found = findPlain(text, searchKey(query));
  return found && [text.slice(0, found.start), text.slice(found.start, found.end), text.slice(found.end)];
};

describe('text to compare', () => {
  it('has no marks and no capitals, however the letters are stored', () => {
    for (const form of ['NFC', 'NFD'] as const) {
      expect(plainText('Nhiệm Vụ ĐƯỜNG đi'.normalize(form))).toBe('nhiem vu duong di');
    }
    expect(plainText(' Đức ')).toBe(' duc ');
    expect(searchKey(' Đức ')).toBe('duc');
  });
});

describe('finding plain text in what was written', () => {
  it.each(['NFC', 'NFD'] as const)('cuts out whole letters with their marks in %s', (form) => {
    const text = 'Đã nhận: Nhiệm vụ ngày'.normalize(form);
    expect(cut(text, 'nhiem vu')).toEqual(
      ['Đã nhận: ', 'Nhiệm vụ', ' ngày'].map((part) => part.normalize(form)),
    );
    expect(cut(text, 'NHIỆM VỤ')).toEqual(cut(text, 'nhiem vu'));
    expect(cut('Con Đường'.normalize(form), 'duong')).toEqual(['Con ', 'Đường'.normalize(form), '']);
  });

  it('is right after letters that are longer or shorter than their plain form', () => {
    expect(cut('🎁👨‍👩‍👧 Quà', 'qua')).toEqual(['🎁👨‍👩‍👧 ', 'Quà', '']);
    expect(cut('İstanbul Işık', 'stan')).toEqual(['İ', 'stan', 'bul Işık']);
    // One Korean letter is three in the plain form, and it is marked as a whole.
    expect(cut('각 a', plainText('각').slice(0, 1))).toEqual(['', '각', ' a']);
    expect(cut('ΟΔΟΣ ΟΔΟΣ', 'οδος')).toEqual(['', 'ΟΔΟΣ', ' ΟΔΟΣ']);
  });

  it('finds nothing without words, or where they are not', () => {
    expect(findPlain('Nhiệm vụ', '')).toBeUndefined();
    expect(findPlain('Nhiệm vụ', 'nhiemvu')).toBeUndefined();
  });
});
