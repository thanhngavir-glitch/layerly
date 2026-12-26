import { PsdError } from './limits.js';

const BLOCK = '8BIM';
const LARGE_BLOCK = '8B64';
/** Blocks whose length takes eight bytes in a PSB. */
const LONG_KEYS = new Set([
  ...['LMsk', 'Lr16', 'Lr32', 'Layr', 'Mt16', 'Mt32', 'Mtrn'],
  ...['Alph', 'FMsk', 'lnk2', 'FEid', 'FXid', 'PxSD'],
]);

export type Block = { signature: string; key: string; content: Uint8Array };

/** Photoshop marks some more of them with a signature of their own. */
export const isLongBlock = ({ signature, key }: Omit<Block, 'content'>, isLarge: boolean) =>
  isLarge && (signature === LARGE_BLOCK || LONG_KEYS.has(key));

/** Reads the numbers of a file, which are all stored with the highest byte first. */
export class Reader {
  at = 0;
  private readonly view: DataView;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  /** Moves on, but never out of the file, because a damaged file can declare anything. */
  skip(length: number): number {
    const start = this.at;
    if (length < 0 || start + length > this.bytes.length)
      throw new PsdError('The file is not complete');
    this.at = start + length;
    return start;
  }

  u8 = () => this.view.getUint8(this.skip(1));
  u16 = () => this.view.getUint16(this.skip(2));
  i16 = () => this.view.getInt16(this.skip(2));
  f64 = () => this.view.getFloat64(this.skip(8));
  u32 = () => this.view.getUint32(this.skip(4));
  i32 = () => this.view.getInt32(this.skip(4));
  /** A length, which takes eight bytes in some places of a PSB. */
  long = (isLong: boolean) =>
    isLong ? Number(this.view.getBigUint64(this.skip(8))) : this.view.getUint32(this.skip(4));

  take(length: number): Uint8Array {
    const start = this.skip(length);
    return this.bytes.subarray(start, this.at);
  }

  text(length: number): string {
    return String.fromCharCode(...this.take(length));
  }

  /** What comes after its own length. */
  takeWithLength = (): Uint8Array => this.take(this.u32());
  takeRest = (): Uint8Array => this.take(this.bytes.length - this.at);
  isAtEnd = () => this.at === this.bytes.length;

  /** The end is filled up with zeros. */
  hasBlock(): boolean {
    const start = this.at;
    if (start + 12 > this.bytes.length) return false;
    const signature = this.text(4);
    this.at = start;
    return signature === BLOCK || signature === LARGE_BLOCK;
  }

  block(isLarge: boolean): Block {
    const name = { signature: this.text(4), key: this.text(4) };
    return { ...name, content: this.take(this.long(isLongBlock(name, isLarge))) };
  }
}
