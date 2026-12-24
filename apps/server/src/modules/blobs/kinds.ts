/** A kind of file that may be stored. What a file is follows from its content, never from its name. */
export type BlobKind = {
  type: string;
  maxBytes: number;
  /** Whether a browser may show it. Everything else is only offered as a download. */
  inline: boolean;
  /** Looks at the first `HEAD_BYTES` bytes, or fewer when the file is shorter. */
  matches(head: Buffer): boolean;
};
export const HEAD_BYTES = 32;

const startsWith = (head: Buffer, bytes: number[]) =>
  bytes.every((byte, index) => head[index] === byte);
const textAt = (head: Buffer, start: number, length: number) =>
  head.toString('latin1', start, start + length);

/** The pictures that can be placed on the canvas. SVG is left out because it can carry scripts. */
export function imageKinds(maxBytes: number): BlobKind[] {
  const kind = (type: string, matches: BlobKind['matches']): BlobKind => ({
    type,
    maxBytes,
    inline: true,
    matches,
  });
  return [
    kind('image/png', (head) => startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    kind('image/jpeg', (head) => startsWith(head, [0xff, 0xd8, 0xff])),
    kind('image/gif', (head) => /^GIF8[79]a$/.test(textAt(head, 0, 6))),
    kind('image/webp', (head) => textAt(head, 0, 4) === 'RIFF' && textAt(head, 8, 4) === 'WEBP'),
  ];
}
