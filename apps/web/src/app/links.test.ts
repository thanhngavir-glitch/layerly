import { describe, expect, it } from 'vitest';
import { nextPath } from './links.js';

const from = (address: string) => nextPath(new URL(address, 'https://design.example.com'));

describe('where to go after signing in', () => {
  it('continues to the file and thread of the link', () => {
    expect(from('/editor/a1-b2?thread=c3')).toBe('/editor/a1-b2?thread=c3');
    expect(from('/signup?code=x&next=%2Feditor%2Fa1-b2')).toBe('/editor/a1-b2');
    expect(from('/login')).toBeUndefined();
  });
  it('never leads to another site', () => {
    for (const next of ['https://evil.example.com', '//evil.example.com', '/editor/../../x', '/editor//evil'])
      expect(from(`/login?next=${encodeURIComponent(next)}`), next).toBeUndefined();
  });
});
