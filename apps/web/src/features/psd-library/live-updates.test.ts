import { expect, it } from 'vitest';
import { concerns } from './live-updates.js';

it('knows whether news is about a folder that is shown', () => {
  expect(concerns({ projectId: 'a' }, ['a'])).toBe(true);
  expect(concerns({ projectId: 'a' }, ['b'])).toBe(false);
  // Files went from one folder to another.
  expect(concerns({ projectId: 'a', others: ['b', 'c'] }, ['c'])).toBe(true);
  // Anything could have changed, or the page shows everything.
  expect(concerns({}, ['a'])).toBe(true);
  expect(concerns({ projectId: 'a' }, [])).toBe(true);
});
