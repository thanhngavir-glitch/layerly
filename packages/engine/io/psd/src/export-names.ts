/** Leaves room for a suffix, a number and an extension within the 255 bytes a file name may have. */
const MAX_BYTES = 180;
const FORBIDDEN = /[/\\:*?"<>|\p{Cc}\p{Cf}\u2028\u2029]/gu;
const RESERVED_ON_WINDOWS = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** Turns the name of a layer into one that every system accepts. Letters with marks stay. */
export function safeFileName(name: string, fallback = 'Layer'): string {
  let safe = name.normalize('NFC').replace(FORBIDDEN, ' ').replace(/\s+/g, ' ').trim();
  const encoder = new TextEncoder();
  if (encoder.encode(safe).length > MAX_BYTES) {
    let bytes = 0;
    let short = '';
    for (const character of safe) {
      bytes += encoder.encode(character).length;
      if (bytes > MAX_BYTES) break;
      short += character;
    }
    safe = short;
  }
  // Windows drops dots and spaces at the end, and hides files that start with a dot elsewhere.
  safe = safe.replace(/^[. ]+|[. ]+$/g, '');
  if (!safe) return fallback;
  return RESERVED_ON_WINDOWS.test(safe) ? `${safe.replace('.', ' ')} layer` : safe;
}

/** Hands out paths that differ even where capital letters do not count. */
export class UniqueNames {
  private readonly taken = new Set<string>();

  /** Tries the name, then “name 2”, “name 3” and so on. */
  take(name: string, folder = ''): string {
    const path = (index: number) =>
      `${folder && `${folder}/`}${index === 1 ? name : `${name} ${index}`}`;
    let index = 1;
    while (this.taken.has(path(index).toLowerCase())) index += 1;
    this.taken.add(path(index).toLowerCase());
    return path(index);
  }
}
