import {
  isInsideInstance,
  overrideKey,
  splitId,
  type DocumentStore,
  type NodeProperties,
  type PropertyReferences,
} from '@design-studio/document';
import { INSTANCE_KEYS, OVERRIDABLE, wholeText, type SceneGraph, type SceneNode } from '@design-studio/scene';
import type { Patch } from './placement.js';
import { spliceRanges, styleRanges } from './text-ranges.js';

const OWN = new Set<string>([...INSTANCE_KEYS, 'componentRef']);
const CHANGEABLE = new Set<string>(OVERRIDABLE);

/** Whether changes to a layer have to be kept by an instance. */
export const isPartOfInstance = (node: SceneNode): boolean =>
  isInsideInstance(node.id) || (node.component !== undefined && !node.problem);

/** The instance around a layer that comes from a component, as the way from the outermost one. */
export const pathAround = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/**
 * Keeps a change to an instance or a layer inside it with the instance. What only the component
 * can decide, such as where its layers are, is left out.
 */
export function writeToInstance(store: DocumentStore, node: SceneNode, patch: Patch): void {
  const { instanceId, path } = splitId(node.id);
  const { properties } = node;
  const keep = (kind: 'layer' | 'component', name: string, value: unknown, at = path) =>
    store.setEntry(instanceId, 'overrides', overrideKey({ path: at, kind, name }), value);
  for (const [key, value] of Object.entries(patch) as [keyof NodeProperties, unknown][]) {
    if (isEqual(properties[key], value)) continue;
    if (!path && OWN.has(key)) {
      if (key === 'bounds') {
        const { width, height } = value as NodeProperties['bounds'];
        const { bounds } = properties;
        if (width !== bounds.width || height !== bounds.height) keep('layer', 'size', { width, height });
      }
      store.setProperty(instanceId, key, value);
    } else if (!path && key === 'name') keep('layer', 'name', value);
    else if (!CHANGEABLE.has(key)) continue;
    else if (key === 'textStyle') {
      // Key by key, so that the others go on following the component.
      for (const [name, part] of Object.entries(value as NodeProperties['textStyle']))
        if (part !== properties.textStyle[name as keyof NodeProperties['textStyle']])
          keep('layer', `textStyle.${name}`, part);
    } else {
      const property = path ? properties.propertyReferences?.[key as keyof PropertyReferences] : undefined;
      if (property) keep('component', property, value, pathAround(path));
      else keep('layer', key, value);
    }
  }
}

/** Replaces characters of a text that comes from a component. */
export function typeInInstance(
  scene: SceneGraph,
  node: SceneNode,
  { start, end, value }: { start: number; end: number; value: string },
): Patch {
  const { characters, styledRanges } = node.properties;
  return withRanges(
    scene,
    node,
    characters.slice(0, start) + value + characters.slice(end),
    spliceRanges(styledRanges, start, end, value.length),
  );
}

/** Styles characters of a text that comes from a component. */
export function styleInInstance(
  scene: SceneGraph,
  node: SceneNode,
  range: { start: number; end: number },
  style: Parameters<typeof styleRanges>[2],
): Patch {
  const { characters, styledRanges } = node.properties;
  return withRanges(scene, node, characters, styleRanges(styledRanges, range, style));
}

/** Leaves the styles out as long as they are the ones that the text gets anyway. */
function withRanges(
  scene: SceneGraph,
  node: SceneNode,
  characters: string,
  styledRanges: NodeProperties['styledRanges'],
): Patch {
  const { instanceId, path } = splitId(node.id);
  const changes = scene.changesOf(instanceId).filter((change) => change.path === path);
  const isChanged = (name: string) => changes.some((change) => change.name === name);
  const master = scene.components.master(node.master!)!.properties;
  const usual =
    characters !== node.properties.characters || isChanged('characters')
      ? wholeText(master, characters.length)
      : master.styledRanges;
  const isUsual = !isChanged('styledRanges') && isEqual(usual, styledRanges);
  return { characters, ...(isUsual ? {} : { styledRanges }) };
}

const isEqual = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
