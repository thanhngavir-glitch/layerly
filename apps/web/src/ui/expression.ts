/** Reads a number or a sum such as `120/2` or `(10+2)*4`. Returns undefined when it is neither. */
export function evaluate(text: string): number | undefined {
  const source = text
    .replace(/\s/g, '')
    .replace(/(%|°|px)$/i, '')
    .replace(/,/g, '.')
    .replace(/[×x]/gi, '*')
    .replace(/÷/g, '/');
  let at = 0;
  const number = (): number => {
    const match = /^(\d+\.?\d*|\.\d+)/.exec(source.slice(at));
    if (!match) return NaN;
    at += match[0].length;
    return Number(match[0]);
  };
  const factor = (): number => {
    const sign = source[at];
    if (sign === '-' || sign === '+') {
      at += 1;
      return sign === '-' ? -factor() : factor();
    }
    if (sign !== '(') return number();
    at += 1;
    const value = sum();
    if (source[at] !== ')') return NaN;
    at += 1;
    return value;
  };
  const product = (): number => {
    let value = factor();
    while (source[at] === '*' || source[at] === '/')
      value = source[at++] === '*' ? value * factor() : value / factor();
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (source[at] === '+' || source[at] === '-')
      value = source[at++] === '+' ? value + product() : value - product();
    return value;
  };
  const value = sum();
  return source.length > 0 && at === source.length && Number.isFinite(value) ? value : undefined;
}

export function formatNumber(value: number, decimals = 2): string {
  const factor = 10 ** decimals;
  return String(Math.round(value * factor) / factor || 0);
}
