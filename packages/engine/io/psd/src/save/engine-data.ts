import { PsdError } from '../limits.js';

/** A value of the text engine and where it is written. `start` and `end` are around all of it. */
export type EngineValue = {
  start: number;
  end: number;
  value: number | string | boolean | null | EngineValue[] | Map<string, EngineValue>;
};

const [SPACE_END, SLASH, BACKSLASH] = [32, 47, 92];
const [ROUND_OPEN, ROUND_CLOSE, SQUARE_OPEN, SQUARE_CLOSE] = [40, 41, 91, 93];
const [ANGLE_OPEN, ANGLE_CLOSE] = [60, 62];
const MAX_DEPTH = 100;

/** Reads the settings of the text engine, which look like the objects of a PDF. */
export function readEngineData(bytes: Uint8Array): EngineValue {
  let at = 0;
  const fail = (): never => {
    throw new PsdError('The text of a layer is stored in an unknown way');
  };
  const skipSpace = () => {
    while (at < bytes.length && bytes[at]! <= SPACE_END) at += 1;
  };
  const word = () => {
    const start = at;
    while (at < bytes.length && bytes[at]! > SPACE_END) at += 1;
    if (at === start) fail();
    return String.fromCharCode(...bytes.subarray(start, at));
  };
  const text = () => {
    const units: number[] = [];
    at += 1;
    while (bytes[at] !== ROUND_CLOSE) {
      if (bytes[at] === BACKSLASH) at += 1;
      if (at >= bytes.length) fail();
      units.push(bytes[at]!);
      at += 1;
    }
    at += 1;
    if (units[0] !== 0xfe || units[1] !== 0xff) return String.fromCharCode(...units);
    let result = '';
    for (let index = 2; index + 1 < units.length; index += 2)
      result += String.fromCharCode(units[index]! * 256 + units[index + 1]!);
    return result;
  };
  const read = (depth: number): EngineValue => {
    if (depth > MAX_DEPTH) fail();
    skipSpace();
    const start = at;
    const done = (value: EngineValue['value']) => ({ start, end: at, value });
    if (bytes[at] === ROUND_OPEN) return done(text());
    if (bytes[at] === SQUARE_OPEN) {
      at += 1;
      const list: EngineValue[] = [];
      for (skipSpace(); bytes[at] !== SQUARE_CLOSE; skipSpace()) list.push(read(depth + 1));
      at += 1;
      return done(list);
    }
    if (bytes[at] === ANGLE_OPEN && bytes[at + 1] === ANGLE_OPEN) {
      at += 2;
      const entries = new Map<string, EngineValue>();
      for (skipSpace(); bytes[at] !== ANGLE_CLOSE; skipSpace()) {
        if (bytes[at] !== SLASH) fail();
        const key = word().slice(1);
        entries.set(key, read(depth + 1));
      }
      at += 2;
      return done(entries);
    }
    const found = word();
    if (found === 'true' || found === 'false') return done(found === 'true');
    if (found === 'null') return done(null);
    if (found.startsWith('/')) return done(found);
    const number = Number(found);
    return Number.isNaN(number) ? fail() : done(number);
  };
  return read(0);
}

/** Follows names and places in lists. */
export function engineAt(
  from: EngineValue | undefined,
  ...path: (string | number)[]
): EngineValue | undefined {
  return path.reduce<EngineValue | undefined>((value, step) => {
    if (Array.isArray(value?.value)) return value.value[Number(step)];
    return value?.value instanceof Map ? value.value.get(String(step)) : undefined;
  }, from);
}

export const listAt = (from: EngineValue | undefined, ...path: (string | number)[]) => {
  const value = engineAt(from, ...path)?.value;
  return Array.isArray(value) ? value : undefined;
};
export const numbersAt = (from: EngineValue | undefined, ...path: (string | number)[]) =>
  listAt(from, ...path)?.map(({ value }) => Number(value));

/** A text the way the engine writes it: two bytes for each unit, with brackets marked. */
export function engineText(text: string): Uint8Array {
  const bytes = [ROUND_OPEN, 0xfe, 0xff];
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    for (const byte of [unit >> 8, unit & 255]) {
      if ([ROUND_OPEN, ROUND_CLOSE, BACKSLASH].includes(byte)) bytes.push(BACKSLASH);
      bytes.push(byte);
    }
  }
  return Uint8Array.from([...bytes, ROUND_CLOSE]);
}

export const engineNumbers = (values: readonly number[]): Uint8Array =>
  new TextEncoder().encode(`[ ${values.join(' ')} ]`);

/** A number with a decimal part as Photoshop writes it: `24.0`, `.025`. */
export function engineDecimal(value: number): string {
  const text = String(Number(value.toFixed(5)));
  return text.includes('.') ? text.replace(/^(-?)0\./, '$1.') : `${text}.0`;
}
