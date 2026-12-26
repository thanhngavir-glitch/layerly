import { PsdError } from '../limits.js';
import { made, spliced } from './bytes.js';
import { readPlaced, refuseUnmovable } from './move.js';
import { blockOf, setBlock, type LayerRecord } from './structure.js';
import { setTextIndex, textIndex } from './text.js';
import type { Item } from './tree.js';

export type Numbers = { next(): number; nextText(): number };

/**
 * A second layer or group with the same content. Like in Photoshop, only the numbers are new, and
 * the copy of a smart object goes on using the same file inside the document.
 */
export function copyItem(
  { record, end, children }: Item,
  numbers: Numbers,
  onCopy: (from: LayerRecord, to: LayerRecord) => void,
): Item {
  const id = numbers.next();
  const copy = copyRecord(record, id, numbers);
  onCopy(record, copy);
  return {
    ...{ id, record: copy },
    ...(end && { end: copyRecord(end, numbers.next(), numbers) }),
    ...(children && { children: children.map((child) => copyItem(child, numbers, onCopy)) }),
  };
}

function copyRecord(record: LayerRecord, id: number, numbers: Numbers): LayerRecord {
  // What cannot be moved is known to the document by a name that would be there twice.
  refuseUnmovable(record);
  const copy = { ...record, isTarget: false };
  // The rows that groups end with have no number in files of other programs.
  if (blockOf(record, 'lyid')) setNumber(copy, id);
  if (textIndex(record) !== undefined) setTextIndex(copy, numbers.nextText());
  copy.blocks = copy.blocks.map((block) =>
    block.key === 'SoLd' || block.key === 'SoLE'
      ? { ...block, content: withOwnName(block.content) }
      : block,
  );
  return copy;
}

export const setNumber = (record: LayerRecord, id: number): void =>
  setBlock(
    record,
    'lyid',
    made((writer) => writer.u32(id)),
  );

/** Every smart object has a name of its own, besides that of the file it shows. */
function withOwnName(content: Uint8Array): Uint8Array {
  const { fields } = readPlaced(content);
  // The document keeps the pictures of the filters by this name.
  if (fields.has('filterFX'))
    throw new PsdError('Smart objects with filters cannot be copied here');
  const field = fields.get('placed');
  if (field?.type !== 'TEXT') return content;
  const name = `${crypto.randomUUID()}\0`;
  const bytes = made((writer) => {
    writer.u32(name.length);
    for (let at = 0; at < name.length; at += 1) writer.u16(name.charCodeAt(at));
  });
  return spliced(content, [{ start: field.start, end: field.end, bytes }]);
}
