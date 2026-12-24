import { expect, it } from 'vitest';
import { demoPerson } from './session.js';
import type { AppConfig } from './store.js';

const demo = { demoAutoLogin: true } as AppConfig;
const at = (pathname: string, search = '') => ({ pathname, search });

it('signs in a sample person on every page of the demo except the account pages', () => {
  expect(demoPerson(demo, at('/'), false)).toBe('1');
  expect(demoPerson(demo, at('/', '?as=2'), false)).toBe('2');
  expect(demoPerson(demo, at('/editor/some-file', '?as=3'), false)).toBe('3');
  expect(demoPerson(demo, at('/admin'), false)).toBe('1');
  for (const page of ['/login', '/signup', '/reset-password'])
    expect(demoPerson(demo, at(page), false)).toBeUndefined();
});

it('leaves people logged out until they open the start page', () => {
  expect(demoPerson(demo, at('/files'), true)).toBeUndefined();
  expect(demoPerson(demo, at('/'), true)).toBe('1');
});

it('never signs anyone in outside of the demo', () => {
  expect(demoPerson({} as AppConfig, at('/'), false)).toBeUndefined();
});
