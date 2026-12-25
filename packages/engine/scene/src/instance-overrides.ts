import { parseOverrideKey, type NodeProperties } from '@design-studio/document';
import { fitSize } from './text-block.js';

/**
 * What an instance changes, arranged like the layers that it is about. The ones inside are found
 * by their id in the component, and those inside of a nested instance below that instance.
 */
export class LayerOverrides {
  /** New values for properties of the layer itself. */
  readonly values = new Map<string, unknown>();
  /** For an instance: the values that it gives to the properties of its component. */
  readonly properties = new Map<string, unknown>();
  readonly inside = new Map<string, LayerOverrides>();

  get isEmpty(): boolean {
    return this.values.size + this.properties.size + this.inside.size === 0;
  }

  /** The changes to a layer inside, by the way that leads to it. */
  at(path: string): LayerOverrides {
    if (!path) return this;
    const [id, ...rest] = path.split('/') as [string, ...string[]];
    let inside = this.inside.get(id);
    if (!inside) this.inside.set(id, (inside = new LayerOverrides()));
    return inside.at(rest.join('/'));
  }

  /** Both together. Where they disagree, this one wins. */
  over(below: LayerOverrides): LayerOverrides {
    const result = new LayerOverrides();
    for (const source of [below, this]) {
      for (const [name, value] of source.values) result.values.set(name, value);
      for (const [id, value] of source.properties) result.properties.set(id, value);
      for (const [id, inside] of source.inside) {
        const known = result.inside.get(id);
        result.inside.set(id, known ? inside.over(known) : inside);
      }
    }
    return result;
  }
}

const NOTHING = new LayerOverrides();

export function readOverrides(raw: NodeProperties['overrides']): LayerOverrides {
  const result = new LayerOverrides();
  for (const [key, value] of Object.entries(raw)) {
    const target = parseOverrideKey(key);
    if (!target) continue;
    const layer = result.at(target.path);
    (target.kind === 'layer' ? layer.values : layer.properties).set(target.name, value);
  }
  return result.isEmpty ? NOTHING : result;
}

/** What an instance can change about the layers that come from its component. */
export const OVERRIDABLE = [
  'visible',
  'locked',
  'opacity',
  'blendMode',
  'fills',
  'strokes',
  'effects',
  'cornerRadius',
  'cornerRadii',
  'clipContent',
  'characters',
  'styledRanges',
  'textStyle',
  'componentRef',
] as const satisfies readonly (keyof NodeProperties)[];
const PLAIN_VALUES = new Set<string>(OVERRIDABLE.filter((name) => name !== 'componentRef'));

/** `size` and `name` only make sense for an instance as a whole. */
export function applyValues(
  properties: NodeProperties,
  values: ReadonlyMap<string, unknown>,
): NodeProperties {
  if (values.size === 0) return properties;
  const result = { ...properties } as NodeProperties & Record<string, unknown>;
  for (const [name, value] of values) {
    if (name.startsWith('textStyle.'))
      result.textStyle = { ...result.textStyle, [name.slice('textStyle.'.length)]: value };
    else if (PLAIN_VALUES.has(name)) (result as Record<string, unknown>)[name] = value;
    else if (name === 'name') result.name = String(value);
    else if (name === 'size') result.bounds = fitSize(result, value as { width: number; height: number });
  }
  if (values.has('characters') && !values.has('styledRanges'))
    result.styledRanges = wholeText(properties, result.characters.length);
  return result;
}

/** Other words cannot keep a style per word, so all of them get the one that the text begins with. */
export function wholeText(
  { styledRanges }: Pick<NodeProperties, 'styledRanges'>,
  length: number,
): NodeProperties['styledRanges'] {
  const first = styledRanges[0];
  return first?.start === 0 && length > 0 ? [{ start: 0, end: length, style: first.style }] : [];
}
