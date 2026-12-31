import { describe, expect, it } from 'vitest';
import { changesPath, hasNews, versionInUse, type PlaneLink, type Work } from './plane-links.js';

const at = '2026-01-01T00:00:00.000Z';
const linkWith = (work?: Partial<Work> | null): PlaneLink => ({
  ...{ code: 'k7m2qx', nodeId: null, isConfirmed: true, key: 'EX-42', name: 'Shop', url: null },
  work: work && {
    task: { key: 'EX-43', name: 'Build the shop', url: null },
    state: 'In Progress',
    taken: null,
    replaced: null,
    tells: ['Binh'],
    sent: null,
    ...work,
  },
});
const taken = { by: ['Binh'], version: 3, at };

describe('the version somebody has for a task', () => {
  it('is the taken one until it was replaced', () => {
    expect(versionInUse(linkWith())).toBeUndefined();
    expect(versionInUse(linkWith(null))).toBeUndefined();
    expect(versionInUse(linkWith({}))).toBeUndefined();
    expect(versionInUse(linkWith({ taken }))).toBe(3);
    expect(versionInUse(linkWith({ taken, replaced: { by: 'Binh', version: 5, at } }))).toBe(5);
  });
  it('is worth telling about while a newer one was not told', () => {
    const sent = { version: 4, at, url: null };
    expect(hasNews(linkWith({}), 4)).toBe(false);
    expect(hasNews(linkWith({ taken }), 3)).toBe(false);
    expect(hasNews(linkWith({ taken }), 4)).toBe(true);
    expect(hasNews(linkWith({ taken, sent }), 4)).toBe(false);
    expect(hasNews(linkWith({ taken, sent }), 5)).toBe(true);
    const replaced = { by: null, version: 5, at };
    expect(hasNews(linkWith({ taken, replaced, sent }), 5)).toBe(false);
    expect(hasNews(linkWith({ taken, tells: [] }), 4)).toBe(false);
  });
  it('has a page with everything that is new', () => {
    expect(changesPath('a1', 'k7m2qx')).toBe('/psd/a1?changes=k7m2qx');
    expect(changesPath('a1', 'k7m2qx', 3)).toBe('/psd/a1?changes=k7m2qx&from=3');
  });
});
