import type { PsdNode, PsdPicture } from './manifest.js';

let count = 0;

/** A layer for tests. Its picture fills the box. */
export function layer(name: string, change: Partial<PsdNode> = {}): PsdNode {
  const frame = change.frame ?? { x: 0, y: 0, width: 10, height: 10 };
  const picture: PsdPicture = { ...frame, hash: name, bytes: 100 };
  return {
    id: (count += 1),
    name,
    kind: 'pixel',
    visible: true,
    opacity: 1,
    blend: 'normal',
    clipped: false,
    frame,
    picture,
    warnings: [],
    ...change,
  };
}

export function group(name: string, children: PsdNode[], change: Partial<PsdNode> = {}): PsdNode {
  return {
    ...layer(name),
    kind: 'group',
    blend: 'pass through',
    picture: undefined,
    children,
    ...change,
  };
}
