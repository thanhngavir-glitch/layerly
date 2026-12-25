import { describe, expect, it } from 'vitest';
import { isInsideInstance, joinId, overrideKey, parseOverrideKey, splitId } from './layer-id.js';

describe('layers inside of an instance', () => {
  it('are named by the way that leads to them', () => {
    expect(joinId('1@1', '')).toBe('1@1');
    expect(joinId('1@1', '2@1/3@1')).toBe('1@1/2@1/3@1');
    expect(splitId('1@1/2@1/3@1')).toEqual({ instanceId: '1@1', path: '2@1/3@1' });
    expect(splitId('1@1')).toEqual({ instanceId: '1@1', path: '' });
    expect(isInsideInstance('1@1')).toBe(false);
    expect(isInsideInstance('1@1/2@1')).toBe(true);
  });
  it('are changed under a key that can be read back', () => {
    for (const target of [
      { path: '', kind: 'layer', name: 'size' },
      { path: '1@1/2@1', kind: 'layer', name: 'textStyle.fontSize' },
      { path: '1@1', kind: 'component', name: 'a:b' },
    ] as const)
      expect(parseOverrideKey(overrideKey(target))).toEqual(target);
    expect(parseOverrideKey('nothing')).toBeUndefined();
    expect(parseOverrideKey('1@1:')).toBeUndefined();
  });
});
