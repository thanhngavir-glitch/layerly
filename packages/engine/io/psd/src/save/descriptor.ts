import type { Reader } from '../byte-reader.js';
import { PsdError } from '../limits.js';

/** A value of a descriptor and where its bytes are, so that it can be replaced on its own. */
export type Field = { type: string; start: number; end: number; value: FieldValue };
export type Descriptor = { name: string; fields: Map<string, Field> };
type FieldValue = number | string | boolean | Uint8Array | Descriptor | Field[] | undefined;

const VERSION = 16;
const MAX_DEPTH = 60;

/** Reads the structure that Photoshop uses for most of its settings, with its version. */
export function readDescriptor(reader: Reader): Descriptor {
  if (reader.u32() !== VERSION) throw new PsdError('A layer has settings of an unknown version');
  return readObject(reader, 0);
}

function readObject(reader: Reader, depth: number): Descriptor {
  if (depth > MAX_DEPTH) throw new PsdError('The settings of a layer are nested too deeply');
  readText(reader);
  const name = readKey(reader);
  const fields = new Map<string, Field>();
  for (let left = reader.u32(); left > 0; left -= 1) {
    const key = readKey(reader);
    fields.set(key, readField(reader, reader.text(4), depth));
  }
  return { name, fields };
}

const readKey = (reader: Reader) => reader.text(reader.u32() || 4);

function readText(reader: Reader): string {
  const length = reader.u32();
  const bytes = reader.take(length * 2);
  return new TextDecoder('utf-16be', { ignoreBOM: true }).decode(bytes).replace(/\0$/, '');
}

function readField(reader: Reader, type: string, depth: number): Field {
  const start = reader.at;
  const value = readValue(reader, type, depth + 1);
  return { type, start, end: reader.at, value };
}

function readValue(reader: Reader, type: string, depth: number): FieldValue {
  switch (type) {
    case 'Objc':
    case 'GlbO':
      return readObject(reader, depth);
    case 'VlLs':
      return Array.from({ length: listLength(reader) }, () =>
        readField(reader, reader.text(4), depth),
      );
    case 'doub':
      return reader.f64();
    case 'UntF':
      reader.skip(4);
      return reader.f64();
    case 'UnFl':
      return void reader.skip(8);
    case 'TEXT':
      return readText(reader);
    case 'enum':
      readKey(reader);
      return readKey(reader);
    case 'long':
      return reader.i32();
    case 'comp':
      return void reader.skip(8);
    case 'bool':
      return reader.u8() !== 0;
    case 'type':
    case 'GlbC':
      readText(reader);
      return readKey(reader);
    case 'alis':
    case 'tdta':
    case 'Pth ':
      return reader.takeWithLength();
    case 'ObAr':
      return readArrays(reader);
    default:
      throw new PsdError('A layer has settings of an unknown kind');
  }
}

/** Every entry takes at least four bytes, so a damaged length is found before the memory is used. */
function listLength(reader: Reader): number {
  const length = reader.u32();
  const from = reader.at;
  reader.skip(length * 4);
  reader.at = from;
  return length;
}

/** Many objects of one kind, with all their first values, then all their second ones. */
function readArrays(reader: Reader): undefined {
  reader.skip(4);
  readText(reader);
  readKey(reader);
  for (let left = reader.u32(); left > 0; left -= 1) {
    readKey(reader);
    if (reader.text(4) !== 'UnFl') throw new PsdError('A layer has settings of an unknown kind');
    reader.skip(4);
    reader.skip(reader.u32() * 8);
  }
}

export const isDescriptor = (value: FieldValue): value is Descriptor =>
  typeof value === 'object' && 'fields' in value;

/** Every number with a decimal part in it, with the name it has and those of all it is inside of. */
export function* numbersIn(
  { fields }: Descriptor,
  path: readonly string[] = [],
): Generator<{ path: readonly string[]; field: Field }> {
  for (const [key, field] of fields) yield* numbersOf(field, [...path, key]);
}

function* numbersOf(
  field: Field,
  path: readonly string[],
): Generator<{ path: readonly string[]; field: Field }> {
  const { value } = field;
  if (isDescriptor(value)) yield* numbersIn(value, path);
  else if (Array.isArray(value)) for (const each of value) yield* numbersOf(each, path);
  else if (field.type === 'doub' || field.type === 'UntF') yield { path, field };
}
