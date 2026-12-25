import { expect, it } from 'vitest';
import { deletedIn } from './relative-time.js';

const HOUR = 3_600_000;
it.each([
  [72 * HOUR, 'Deleted in 3 days'],
  [71 * HOUR, 'Deleted in 3 days'],
  [48 * HOUR, 'Deleted in 2 days'],
  [24 * HOUR, 'Deleted in 1 day'],
  [5 * HOUR, 'Deleted in 5 hours'],
  [HOUR / 2, 'Deleted within the hour'],
  [-HOUR, 'Deleted within the hour'],
])('says when a version goes that is there for %i ms more', (left, text) => {
  const now = Date.parse('2030-01-01T00:00:00Z');
  expect(deletedIn(new Date(now + left).toISOString(), now)).toBe(text);
});
