import { describe, expect, it } from 'vitest';
import { makePsd } from '../samples.js';
import { readStructure } from './structure.js';
import { box, edited } from './test-parts.js';

const [shared, single] = [
  '20953ddb-9391-11ec-b4f1-c15674f50bc4',
  '5e1713ab-0e1c-4a7f-8d3b-0a4c2f1f9d11',
] as const;
const smart = (id: number, file: string) =>
  box(id, 0, {
    placedLayer: {
      ...{ id: file, type: 'raster' as const, width: 10, height: 10 },
      transform: [0, 0, 10, 0, 10, 10, 0, 10],
    },
  });
// Three bytes, so that the entry has to be filled up to a multiple of four.
const linkedFiles = [shared, single].map((id) => ({
  ...{ id, name: 'made.png', type: 'png ', creator: '8BIM' },
  data: Uint8Array.of(1, 2, 3),
}));

describe.each([false, true])('the files inside a document (PSB: %s)', (isLarge) => {
  const document = makePsd(
    20,
    20,
    [
      ...[smart(1, shared), smart(2, shared)],
      { id: 3, name: 'Group', children: [smart(4, single), box(5)] },
    ],
    { isLarge, linkedFiles },
  );
  /** Which of the files are still there. */
  const filesIn = (bytes: Uint8Array) => {
    const all = readStructure(bytes)
      .globals.filter(({ key }) => key.startsWith('lnk'))
      .map(({ content }) => Buffer.from(content).toString('latin1'))
      .join('');
    return [shared, single].filter((id) => all.includes(id));
  };
  const without = (...ids: number[]) =>
    edited(
      document,
      ids.map((id) => ({ type: 'delete', id })),
    ).after;

  it('starts with all of them', () => {
    expect(filesIn(document)).toEqual([shared, single]);
  });

  it('go with the last layer that shows them, also inside a group', () => {
    expect(filesIn(without(4))).toEqual([shared]);
    expect(filesIn(without(3))).toEqual([shared]);
    expect(filesIn(without(1, 2, 4))).toEqual([]);
  });

  it('stay while another layer shows them', () => {
    expect(filesIn(without(1))).toEqual([shared, single]);
    expect(filesIn(without(5))).toEqual([shared, single]);
  });
});
