/** Puts numbers and bytes one after the other, the highest byte of a number first. */
export class Writer {
  private bytes = new Uint8Array(256);
  private view = new DataView(this.bytes.buffer);
  length = 0;

  private grow(by: number): number {
    const at = this.length;
    this.length += by;
    if (this.length > this.bytes.length) {
      const larger = new Uint8Array(Math.max(this.length, this.bytes.length * 2));
      larger.set(this.bytes);
      this.bytes = larger;
      this.view = new DataView(larger.buffer);
    }
    return at;
  }

  // The place is made first, because that can move everything to a larger piece of memory.
  private number(size: number, write: (view: DataView, at: number) => void): void {
    const at = this.grow(size);
    write(this.view, at);
  }

  u8 = (value: number) => this.number(1, (view, at) => view.setUint8(at, value));
  u16 = (value: number) => this.number(2, (view, at) => view.setUint16(at, value));
  i16 = (value: number) => this.number(2, (view, at) => view.setInt16(at, value));
  u32 = (value: number) => this.number(4, (view, at) => view.setUint32(at, value));
  i32 = (value: number) => this.number(4, (view, at) => view.setInt32(at, value));
  f64 = (value: number) => this.number(8, (view, at) => view.setFloat64(at, value));
  /** A length, which takes eight bytes in some places of a PSB. */
  long = (value: number, isLong: boolean) =>
    isLong ? this.number(8, (view, at) => view.setBigUint64(at, BigInt(value))) : this.u32(value);
  put(part: Uint8Array): void {
    const at = this.grow(part.length);
    this.bytes.set(part, at);
  }
  text = (value: string) => this.put(Uint8Array.from(value, (letter) => letter.charCodeAt(0)));
  zeros = (count: number) => void this.grow(count);

  done = (): Uint8Array => this.bytes.slice(0, this.length);
}

/** How many bytes are missing until a length can be divided by `step`. */
export const missingTo = (step: number, length: number): number => (step - (length % step)) % step;

/** Writes with a function, for parts that are kept as bytes. */
export function made(write: (writer: Writer) => void): Uint8Array {
  const writer = new Writer();
  write(writer);
  return writer.done();
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, at) => value === b[at]);
}

/** Replaces parts of some bytes. The places are those before any of them is replaced. */
export type Splice = { start: number; end: number; bytes: Uint8Array };
export function spliced(source: Uint8Array, splices: readonly Splice[]): Uint8Array {
  const writer = new Writer();
  let at = 0;
  for (const { start, end, bytes } of [...splices].sort((a, b) => a.start - b.start)) {
    writer.put(source.subarray(at, start));
    writer.put(bytes);
    at = end;
  }
  writer.put(source.subarray(at));
  return writer.done();
}
