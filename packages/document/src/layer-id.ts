/**
 * Layers inside of an instance are not part of the document. Their id is the id of the instance,
 * then those of the instances on the way, and last the id of the layer in its component.
 */
const SEPARATOR = '/';

export const joinId = (instanceId: string, path: string): string =>
  path ? `${instanceId}${SEPARATOR}${path}` : instanceId;

/** Whether a layer comes from a component, so that only its look can be changed. */
export const isInsideInstance = (id: string): boolean => id.includes(SEPARATOR);

/** The instance in the document that an id belongs to, and the way from there. */
export function splitId(id: string): { instanceId: string; path: string } {
  const at = id.indexOf(SEPARATOR);
  return at < 0 ? { instanceId: id, path: '' } : { instanceId: id.slice(0, at), path: id.slice(at + 1) };
}

/**
 * What an instance changes: a property of the layer at `path`, or the value that the instance at
 * `path` gives to a property of its component. The path is empty for the instance itself.
 */
export type OverrideTarget = { path: string; kind: 'layer' | 'component'; name: string };

export const overrideKey = ({ path, kind, name }: OverrideTarget): string =>
  `${path}${kind === 'layer' ? ':' : '#'}${name}`;

export function parseOverrideKey(key: string): OverrideTarget | undefined {
  const at = key.search(/[:#]/);
  if (at < 0 || at === key.length - 1) return undefined;
  return { path: key.slice(0, at), kind: key[at] === ':' ? 'layer' : 'component', name: key.slice(at + 1) };
}
