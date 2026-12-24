import { describe, expect, it } from 'vitest';
import { changeSetting, DEFAULT_SETTING, nextSetting } from './export-jobs.js';

describe('export settings', () => {
  it('offers the next size for each new setting', () => {
    const settings = [DEFAULT_SETTING];
    for (let count = 0; count < 3; count += 1) settings.push(nextSetting(settings));
    expect(settings.map(({ scale, suffix }) => [scale, suffix])).toEqual([
      [1, ''],
      [2, '@2x'],
      [3, '@3x'],
      [4, '@4x'],
    ]);
  });
  it('keeps the suffix in step with the size until somebody types one', () => {
    const large = changeSetting(DEFAULT_SETTING, { scale: 3 });
    expect(large.suffix).toBe('@3x');
    expect(changeSetting(large, { format: 'PDF' }).suffix).toBe('');
    const typed = changeSetting(large, { suffix: '-large' });
    expect(changeSetting(typed, { scale: 2 })).toEqual({ format: 'PNG', scale: 2, suffix: '-large' });
  });
});
