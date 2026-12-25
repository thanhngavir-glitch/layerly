import { describe, expect, it } from 'vitest';
import { addSetting, changeSetting } from './settings.js';

describe('export settings', () => {
  it('starts at the size of the original and offers the missing sizes next', () => {
    const three = addSetting(addSetting(addSetting([])));
    expect(three.map(({ scale, suffix }) => [scale, suffix])).toEqual([
      [1, ''],
      [2, '@2x'],
      [3, '@3x'],
    ]);
    expect(new Set(addSetting(three).map(({ id }) => id)).size).toBe(4);
  });

  it('takes the format of the last row', () => {
    const one = changeSetting(addSetting([]), 1, { format: 'jpg', background: '#112233' });
    expect(addSetting(one)[1]).toMatchObject({ format: 'jpg', background: '#112233', scale: 2 });
  });

  it('changes the suffix with the size, but keeps one that somebody wrote', () => {
    const start = addSetting([]);
    expect(changeSetting(start, 1, { scale: 3 })[0]!.suffix).toBe('@3x');
    const own = changeSetting(start, 1, { suffix: '-large' });
    expect(changeSetting(own, 1, { scale: 2 })[0]!.suffix).toBe('-large');
  });
});
