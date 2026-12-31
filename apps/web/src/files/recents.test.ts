import { describe, expect, it } from 'vitest';
import type { FileRecord } from '../app/api.js';
import { arrange, ownEntry, recentEntry, type RecentRecord } from './recents.js';

const me = { id: 'me', name: 'Me' };
const other = { id: 'other', name: 'Somebody' };
const file = (id: string, more: Partial<FileRecord> = {}): FileRecord => ({
  ...{ id, name: id, ownerId: me.id, isPrivate: false },
  ...{ createdAt: '2026-01-01', updatedAt: '2026-01-02' },
  ...more,
});
const opened = (record: FileRecord, openedAt: string): RecentRecord => ({
  ...record,
  ...{ kind: 'file', openedAt, maker: record.ownerId === me.id ? me : other },
});
const psd = (status: 'ready' | 'failed'): RecentRecord => ({
  ...{ kind: 'psd', id: 'p', name: 'popup.psd', hash: 'abc', status },
  ...{ openedAt: '2026-03-01', maker: me },
});

describe('entries of the file list', () => {
  it('can be renamed and deleted only when they are design files of this person', () => {
    expect(ownEntry(file('mine'), me).own).toBeDefined();
    expect(recentEntry(opened(file('mine'), '2026-03-01'), me.id).own).toBeDefined();
    expect(recentEntry(opened(file('theirs', { ownerId: other.id }), '2026-03-01'), me.id).own).toBeUndefined();
    expect(recentEntry(psd('ready'), me.id).own).toBeUndefined();
  });
  it('lead to the page for their kind and only have a picture that is there', () => {
    const drawn = recentEntry(opened(file('a', { thumbnailAt: 5 }), '2026-03-01'), me.id);
    expect([drawn.path, drawn.picture]).toEqual(['/editor/a', '/api/files/a/thumbnail?v=5']);
    expect(recentEntry(opened(file('a'), '2026-03-01'), me.id).picture).toBeUndefined();
    const ready = recentEntry(psd('ready'), me.id);
    expect([ready.path, ready.picture]).toEqual(['/psd/p', '/api/psds/p/thumbnail?v=abc']);
    expect(recentEntry(psd('failed'), me.id).picture).toBeUndefined();
  });
  it('are found by name and sorted by when they were viewed, or by name', () => {
    const records = [
      opened(file('Beta poster'), '2026-02-01'),
      psd('ready'),
      opened(file('Alpha poster'), '2026-01-01'),
    ];
    const entries = records.map((record) => recentEntry(record, me.id));
    const names = (query: string, order: 'time' | 'name') =>
      arrange(entries, query, order).map(({ name }) => name);
    expect(names('', 'time')).toEqual(['popup.psd', 'Beta poster', 'Alpha poster']);
    expect(names('', 'name')).toEqual(['Alpha poster', 'Beta poster', 'popup.psd']);
    expect(names(' POSTER', 'time')).toEqual(['Beta poster', 'Alpha poster']);
  });
});
