import { describe, expect, it } from 'vitest';
import { fromHsv, parseHex, toHex, toHsv } from './color.js';
import { evaluate, formatNumber } from './expression.js';

describe('number fields', () => {
  it.each([
    ['120', 120],
    ['-12.5', -12.5],
    ['120/2', 60],
    ['16*3+4', 52],
    ['(10+2)*4', 48],
    ['10 - 2 - 3', 5],
    ['100/5/2', 10],
    ['50%', 50],
    ['45°', 45],
    ['12px', 12],
    ['1,5', 1.5],
    ['3x4', 12],
    ['-(2+3)', -5],
  ])('reads %s', (text, value) => expect(evaluate(text)).toBeCloseTo(value));

  it.each(['', 'abc', '1/0', '2+', '(1', '1 2)', '1..2', 'alert(1)'])('rejects "%s"', (text) =>
    expect(evaluate(text)).toBeUndefined(),
  );

  it('shows at most two decimals and never a negative zero', () => {
    expect(formatNumber(1.005)).toBe('1');
    expect(formatNumber(10.126)).toBe('10.13');
    expect(formatNumber(-0.0001)).toBe('0');
  });
});

describe('colours', () => {
  it('reads full and short hex values', () => {
    expect(toHex(parseHex('#0b6fc4')!)).toBe('0B6FC4');
    expect(toHex(parseHex('f80')!)).toBe('FF8800');
    expect(toHex(parseHex('c')!)).toBe('CCCCCC');
    expect(parseHex('12345')).toBeUndefined();
    expect(parseHex('zzzzzz')).toBeUndefined();
  });

  it.each(['FF0000', '00FF00', '0000FF', '0B6FC4', 'FFFFFF', '000000', '7F3FE0'])(
    'keeps %s through hue, saturation and brightness',
    (hex) => expect(toHex(fromHsv(toHsv(parseHex(hex)!)))).toBe(hex),
  );
});
