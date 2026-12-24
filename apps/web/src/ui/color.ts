export type Rgb = { r: number; g: number; b: number };
export type Hsv = { h: number; s: number; v: number };

const channel = (value: number) =>
  Math.round(Math.max(0, Math.min(1, value)) * 255)
    .toString(16)
    .padStart(2, '0');

export function toHex({ r, g, b }: Rgb): string {
  return `${channel(r)}${channel(g)}${channel(b)}`.toUpperCase();
}

/** Accepts `#0B6FC4`, `0b6fc4` and the short forms `f80` and `f`. */
export function parseHex(text: string): Rgb | undefined {
  const digits = text.trim().replace(/^#/, '');
  if (!/^[0-9a-f]+$/i.test(digits)) return undefined;
  const full =
    digits.length === 6 || digits.length === 8
      ? digits.slice(0, 6)
      : digits.length === 3 || digits.length === 4
        ? [...digits.slice(0, 3)].map((digit) => digit + digit).join('')
        : digits.length <= 2
          ? digits.repeat(6).slice(0, 6)
          : undefined;
  if (!full) return undefined;
  const at = (index: number) => parseInt(full.slice(index, index + 2), 16) / 255;
  return { r: at(0), g: at(2), b: at(4) };
}

export function toHsv({ r, g, b }: Rgb): Hsv {
  const v = Math.max(r, g, b);
  const range = v - Math.min(r, g, b);
  let h = 0;
  if (range > 0) {
    if (v === r) h = ((g - b) / range + 6) % 6;
    else if (v === g) h = (b - r) / range + 2;
    else h = (r - g) / range + 4;
  }
  return { h: h * 60, s: v === 0 ? 0 : range / v, v };
}

export function fromHsv({ h, s, v }: Hsv): Rgb {
  const at = (offset: number) => {
    const k = (offset + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return { r: at(5), g: at(3), b: at(1) };
}
