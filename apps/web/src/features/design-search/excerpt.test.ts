import { describe, expect, it } from 'vitest';
import { excerptOf } from './excerpt.js';

describe('the piece of text around a hit', () => {
  it('shows a short text as a whole, on one line', () => {
    expect(excerptOf('Nhận\nnhiệm\tvụ mới', 'nhiem vu')).toEqual({
      before: 'Nhận ',
      hit: 'nhiệm vụ',
      after: ' mới',
    });
    expect(excerptOf('Nhận', 'vu')).toBeUndefined();
    expect(excerptOf('Nhận', '  ')).toBeUndefined();
  });

  it('starts with a whole word and says that there is more', () => {
    const long = `${'Hoàn thành thử thách '.repeat(20)}để mở đường tới cổng ${'tiếp theo '.repeat(30)}`;
    for (const form of ['NFC', 'NFD'] as const) {
      const { before, hit, after } = excerptOf(long.normalize(form), 'DUONG')!;
      expect(hit).toBe('đường'.normalize(form));
      expect(before).toMatch(/^…\p{L}/u);
      expect(long.normalize(form)).toContain(before.slice(1) + hit);
      expect(before.length).toBeLessThan(20);
      expect(after.normalize('NFC')).toMatch(/^ tới.*…$/);
      expect(after.length).toBeLessThan(90);
    }
  });

  it('never cuts a letter in two', () => {
    for (const text of ['ệ'.normalize('NFD').repeat(30), '🎁'.repeat(30)]) {
      const { before } = excerptOf(`${text}đích`, 'dich')!;
      expect(text.endsWith(before.slice(1))).toBe(true);
      expect(before[1]).toBe(text[0]);
    }
  });
});
