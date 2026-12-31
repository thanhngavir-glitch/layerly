import { describe, expect, it } from 'vitest';
import { invitePath, nextPath } from './links.js';

const from = (address: string) => nextPath(new URL(address, 'https://design.example.com'));

describe('where to go after signing in', () => {
  it('continues to the file and thread of the link', () => {
    expect(from('/editor/a1-b2?thread=c3')).toBe('/editor/a1-b2?thread=c3');
    expect(from('/signup?code=x&next=%2Feditor%2Fa1-b2')).toBe('/editor/a1-b2');
    expect(from('/login')).toBeUndefined();
  });
  it('continues to Photoshop files and their folders', () => {
    expect(from('/psd/a1-b2')).toBe('/psd/a1-b2');
    expect(from('/login?next=%2Fpsd%2Ffolder%2Fa1-b2')).toBe('/psd/folder/a1-b2');
    expect(from('/psd')).toBeUndefined();
    expect(from('/psd/a1/versions')).toBe('/psd/a1/versions');
    expect(from('/psd/a1/versions/b2?thread=c3')).toBe('/psd/a1/versions/b2?thread=c3');
    expect(from('/psd/a1/other/b2')).toBeUndefined();
    expect(from('/psd/a1?thread=c3')).toBe('/psd/a1?thread=c3');
    expect(from('/psd/a1?comments')).toBe('/psd/a1?comments');
    expect(from('/psd/a1?next=c3')).toBeUndefined();
  });
  it('continues to the changes that a comment in Plane leads to', () => {
    for (const path of [
      '/s/k7m2qx?from=3',
      '/psd/a1?changes=k7m2qx',
      '/psd/a1?changes=k7m2qx&from=3',
    ]) {
      expect(from(path)).toBe(path);
      expect(from(`/login?next=${encodeURIComponent(path)}`)).toBe(path);
    }
    for (const path of [
      '/s/k7m2qx?from=x',
      '/s/k7m2qx?from=3&next=//evil',
      '/psd/a1?changes=//evil',
    ])
      expect(from(path), path).toBeUndefined();
  });
  it('is the file that an invite was made for', () => {
    expect(invitePath('fresh-mango-42', '/editor/a1-b2')).toBe(
      '/signup?code=fresh-mango-42&next=%2Feditor%2Fa1-b2',
    );
    expect(from(invitePath('fresh-mango-42', '/editor/a1-b2'))).toBe('/editor/a1-b2');
    expect(invitePath('fresh-mango-42')).toBe('/signup?code=fresh-mango-42');
    expect(invitePath('')).toBe('/signup');
  });
  it('continues to a short link and to the frame that it names', () => {
    expect(from('/s/k7m2qx')).toBe('/s/k7m2qx');
    expect(from('/login?next=%2Fs%2Fk7m2qx')).toBe('/s/k7m2qx');
    const scene = '/editor/a1-b2?scene=1%402&link=k7m2qx';
    expect(from(scene)).toBe(scene);
    expect(from(`/login?next=${encodeURIComponent(scene)}`)).toBe(scene);
    for (const next of [
      '/editor/a1?scene=1%402',
      '/editor/a1?link=k7m2qx&scene=1%402',
      `${scene}&next=//evil`,
      '/s',
      '/s/',
    ])
      expect(from(`/login?next=${encodeURIComponent(next)}`), next).toBeUndefined();
  });
  it('never leads to another site', () => {
    for (const next of [
      'https://evil.example.com',
      '//evil.example.com',
      '/editor/../../x',
      '/editor//evil',
      '/psd//evil',
      '/psd/../x',
      '/s//x',
      '/s/../x',
      '/editor/a1?scene=//evil.example.com&link=k7m2qx',
    ])
      expect(from(`/login?next=${encodeURIComponent(next)}`), next).toBeUndefined();
  });
});
