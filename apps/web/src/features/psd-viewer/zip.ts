import { Zip, ZipPassThrough } from 'fflate';

/** Finished parts go into a blob, which the browser can keep outside of its memory. */
const PART_BYTES = 16 * 1024 * 1024;

/** Collects files in one archive. Pictures are compressed already, so they are only stored. */
export class ZipWriter {
  private readonly zip: Zip;
  private readonly parts: Blob[] = [];
  private chunks: Uint8Array<ArrayBuffer>[] = [];
  private size = 0;
  private failure?: Error;

  constructor(private readonly date = new Date()) {
    this.zip = new Zip((error, chunk) => {
      if (error) this.failure = error;
      else this.keep(chunk);
    });
  }

  add(path: string, bytes: Uint8Array): void {
    const file = new ZipPassThrough(path);
    file.mtime = this.date;
    this.zip.add(file);
    file.push(bytes, true);
    this.check();
  }

  finish(): Blob {
    this.zip.end();
    this.check();
    this.flush();
    return new Blob(this.parts, { type: 'application/zip' });
  }

  private check(): void {
    if (this.failure) throw this.failure;
  }

  private keep(chunk: Uint8Array): void {
    this.chunks.push(chunk as Uint8Array<ArrayBuffer>);
    this.size += chunk.length;
    if (this.size >= PART_BYTES) this.flush();
  }

  private flush(): void {
    this.parts.push(new Blob(this.chunks));
    this.chunks = [];
    this.size = 0;
  }
}
