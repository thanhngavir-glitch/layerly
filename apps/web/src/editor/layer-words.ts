import type { Rect } from '@design-studio/geometry';
import type { SceneGraph, SceneNode } from '@design-studio/scene';

/** The words of a layer that is a picture in this file, like a text layer of a PSD. */
type PictureWords = (id: string) => readonly string[] | undefined;

/**
 * What a person reads in these layers, in the order they would read it. Hidden layers inside of
 * them are left out, as nobody sees them.
 */
export function wordsIn(
  scene: Pick<SceneGraph, 'getNode'>,
  ids: readonly string[],
  pictureWords: PictureWords = () => undefined,
): string[] {
  const nodesOf = (all: readonly string[]) =>
    all.map((id) => scene.getNode(id)).filter((node) => node !== undefined);
  const wordsOf = (node: SceneNode): string[] => {
    if (node.type === 'TEXT') return [node.properties.characters];
    const words = pictureWords(node.id);
    if (words) return [...words];
    return inReadingOrder(partsOf(node)).flatMap(wordsOf);
  };
  /** A group only holds layers together, so what is in it is read along with what is around it. */
  const partsOf = (node: SceneNode): SceneNode[] =>
    nodesOf(node.children)
      .filter(({ properties }) => properties.visible)
      .flatMap((child) =>
        child.type === 'GROUP' && !pictureWords(child.id) ? partsOf(child) : [child],
      );
  return inReadingOrder(nodesOf(ids))
    .flatMap(wordsOf)
    .filter((words) => words.trim() !== '');
}

const middle = ({ y, height }: Rect) => y + height / 2;
const holds = ({ y, height }: Rect, at: number) => at >= y && at <= y + height;

/** Rows from top to bottom, and each row from left to right. */
export function inReadingOrder<T extends { bounds: Rect }>(items: readonly T[]): T[] {
  const rows: T[][] = [];
  for (const item of [...items].sort((a, b) => middle(a.bounds) - middle(b.bounds))) {
    const first = rows.at(-1)?.[0]?.bounds;
    // Beside each other, and not a small text next to a part of a tall one.
    const isBeside =
      first && holds(first, middle(item.bounds)) && holds(item.bounds, middle(first));
    if (isBeside) rows.at(-1)!.push(item);
    else rows.push([item]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.bounds.x - b.bounds.x));
}
