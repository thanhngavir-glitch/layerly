import { Reader } from '../byte-reader.js';
import { made, missingTo } from './bytes.js';
import { readPlaced } from './move.js';
import { blockOf, type GlobalBlock, type LayerRecord, type PsdStructure } from './structure.js';

/** The blocks of a document with the files that its smart objects are made of. */
const LINKED_FILES = new Set(['lnk2', 'lnk3', 'lnkD', 'lnkE']);

/** The name of the file inside the document that a smart object shows. */
function linkedFile(record: LayerRecord): string | undefined {
  const block = blockOf(record, 'SoLd', 'SoLE');
  const name = block && readPlaced(block.content).fields.get('Idnt')?.value;
  return typeof name === 'string' ? name : undefined;
}

/**
 * Takes out the files that only deleted layers have used. Photoshop does not open a document
 * that has a file without a smart object for it.
 */
export function dropLinkedFiles(file: PsdStructure, deleted: readonly LayerRecord[]): void {
  const kept = new Set(file.records.map(linkedFile));
  const unused = new Set(deleted.map(linkedFile).filter((name) => name && !kept.has(name)));
  if (unused.size === 0) return;
  file.globals = file.globals.map((block) =>
    LINKED_FILES.has(block.key) ? withoutFiles(block, unused) : block,
  );
}

function withoutFiles(block: GlobalBlock, unused: ReadonlySet<string | undefined>): GlobalBlock {
  const reader = new Reader(block.content);
  const kept: Uint8Array[] = [];
  while (!reader.isAtEnd()) {
    const start = reader.at;
    const length = reader.long(true);
    const from = reader.at;
    // The kind and version of the entry come before its name.
    reader.skip(8);
    const name = reader.text(reader.u8());
    reader.at = from;
    reader.skip(length + missingTo(4, length));
    if (!unused.has(name)) kept.push(block.content.subarray(start, reader.at));
  }
  return { ...block, content: made((writer) => kept.forEach((entry) => writer.put(entry))) };
}
