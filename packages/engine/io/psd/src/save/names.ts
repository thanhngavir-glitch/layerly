import { made, missingTo, sameBytes } from './bytes.js';
import { blockOf, setBlock, type LayerRecord } from './structure.js';

const SHORT_NAME = 31;
/** Photoshop on a Mac writes the short name with these characters, and `?` for all others. */
const MAC_LETTERS = new Map(
  Array.from({ length: 128 }, (_, index) => [
    new TextDecoder('macintosh').decode(Uint8Array.of(index + 128)),
    index + 128,
  ]),
);

function shortByte(letter: string): number {
  const code = letter.codePointAt(0)!;
  return code < 128 ? code : (MAC_LETTERS.get(letter) ?? '?'.charCodeAt(0));
}

/** Changes both names of a layer. Photoshop shows the long one. */
export function renameRecord(record: LayerRecord, name: string): void {
  const short = Uint8Array.from([...name.normalize('NFC')].slice(0, SHORT_NAME), shortByte);
  record.shortName = made((writer) => {
    writer.u8(short.length);
    writer.put(short);
    writer.zeros(missingTo(4, short.length + 1));
  });
  setBlock(
    record,
    'luni',
    made((writer) => {
      writer.u32(name.length);
      for (let index = 0; index < name.length; index += 1) writer.u16(name.charCodeAt(index));
      writer.zeros(missingTo(4, writer.length));
    }),
  );
  // Otherwise the name of a text would go on following what the text says.
  if (record.blocks.some(({ key }) => key === 'lnsr')) setBlock(record, 'lnsr', SET_BY_HAND);
}

const SET_BY_HAND = new TextEncoder().encode('layr');
const AS_TEXT = new TextEncoder().encode('rend');
const LONGEST_AS_TEXT = 63;

/** The name of a text follows what it says until somebody gives it another one. */
export function renameLikeText(record: LayerRecord, text: string): void {
  const source = blockOf(record, 'lnsr');
  if (!source || !sameBytes(source.content, AS_TEXT)) return;
  const line = [...text.replace(/[\n\r\u0003]/g, ' ')];
  renameRecord(record, line.slice(0, LONGEST_AS_TEXT).join(''));
  setBlock(record, 'lnsr', AS_TEXT);
}
