import { defaultNodeProperties, type NodeProperties } from '@design-studio/document';
import type { DesignReader } from './node-memory.js';

const DEFAULTS = defaultNodeProperties() as Record<string, unknown>;

/** Whether two values say the same, whatever the order of their names is. */
export function isSame(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => isSame(left[key], right[key]));
}

/** What is different from a new layer. */
export function compact(properties: Partial<NodeProperties>): Partial<NodeProperties> {
  return Object.fromEntries(
    Object.entries(properties).filter(
      ([key, value]) => value !== undefined && !isSame(value, DEFAULTS[key]),
    ),
  );
}

/** The names of everything that two layers do not have in common. */
export function differences(
  a: Partial<NodeProperties>,
  b: Partial<NodeProperties>,
): (keyof NodeProperties)[] {
  const [left, right] = [compact(a), compact(b)] as Record<string, unknown>[];
  return [...new Set([...Object.keys(left!), ...Object.keys(right!)])].filter(
    (key) => !isSame(left![key], right![key]),
  ) as (keyof NodeProperties)[];
}

/** They only matter in the design file and do not change how a layer looks. */
export const ONLY_IN_DESIGN: ReadonlySet<string> = new Set([
  ...['constraints', 'lockAspectRatio', 'exportSettings', 'reactions', 'annotations'],
  ...['layoutAlign', 'layoutGrow', 'layoutPositioning', 'hyperlink', 'propertyReferences'],
]);

/** Two different texts practically never give the same one. */
function shortHash(text: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${(b >>> 0).toString(16).padStart(8, '0')}${(a >>> 0).toString(16).padStart(8, '0')}`;
}

const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, each]) => [key, sorted(each)]),
  );
};

/** What the PSD has settings of its own for. The rest of a look is in the pixels. */
const KEPT_BESIDE = ['name', 'visible', 'locked', 'opacity'];

/**
 * Stands for the look of a layer with everything inside it. With `isWhole` also for what is not in
 * its pixels, such as its name and place.
 */
export function lookOf(store: DesignReader, id: string, isWhole = false): string {
  const describe = (nodeId: string, isTop: boolean): unknown => {
    const node = store.getNode(nodeId, false);
    if (!node) return undefined;
    const { bounds, transform, ...rest } = compact(node.properties) as NodeProperties;
    const { width, height } = node.properties.bounds;
    const place = isTop && !isWhole ? { width, height } : { bounds, transform };
    const look = Object.entries(rest).filter(
      ([key]) => !ONLY_IN_DESIGN.has(key) && (!isTop || isWhole || !KEPT_BESIDE.includes(key)),
    );
    const children = store.getChildren(nodeId).map((child) => describe(child, false));
    return { type: node.type, ...Object.fromEntries(look), ...place, children };
  };
  return shortHash(JSON.stringify(sorted(describe(id, true))));
}
