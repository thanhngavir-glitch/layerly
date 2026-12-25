import type { ComponentProperty, NodeType } from '@design-studio/document';
import type { ComponentInfo, ComponentLibrary } from './component-library.js';

export type PropertyDefinition = ComponentProperty & { id: string };
/** What a property of the component can decide about one of its layers. */
export const REFERENCES = {
  BOOLEAN: 'visible',
  TEXT: 'characters',
  INSTANCE_SWAP: 'componentRef',
} as const;
export type LayerPropertyType = keyof typeof REFERENCES;

/** What keeps the properties of a component: its set, or the component itself. */
export const ownerOf = ({ id, setId }: Pick<ComponentInfo, 'id' | 'setId'>): string => setId ?? id;

/** The properties of a component or a set, in the order in which they were added. */
export function definitionsOf(library: ComponentLibrary, owner: string): PropertyDefinition[] {
  return Object.entries(library.master(owner)?.properties.componentProperties ?? {})
    .map(([id, definition]) => ({ ...definition, id }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

export function variantsOf(library: ComponentLibrary, setId: string): string[] {
  const children = library.master(setId)?.children ?? [];
  return children.filter((id) => library.master(id)?.type === 'COMPONENT');
}

/** A component that was put into a set goes by its name until somebody says what it is. */
export function variantValue(library: ComponentLibrary, variant: string, property: string): string {
  const { name = '', variantProperties = {} } = library.master(variant)?.properties ?? {};
  return variantProperties[property] ?? name;
}

/** "State=Pressed, Size=Large" */
export function variantName(library: ComponentLibrary, setId: string, variant: string): string {
  const parts = definitionsOf(library, setId)
    .filter(({ type }) => type === 'VARIANT')
    .map(({ id, name }) => `${name}=${variantValue(library, variant, id)}`);
  return parts.join(', ') || (library.master(variant)?.properties.name ?? '');
}

/** Every value that a variant has, in the order of the variants. */
export function valuesOf(library: ComponentLibrary, setId: string, property: string): string[] {
  return [...new Set(variantsOf(library, setId).map((id) => variantValue(library, id, property)))];
}

/** The variant with another value that has the most in common with the one that is shown. */
export function variantWith(
  library: ComponentLibrary,
  setId: string,
  current: string,
  property: string,
  value: string,
): string | undefined {
  const others = definitionsOf(library, setId).filter(
    ({ id, type }) => type === 'VARIANT' && id !== property,
  );
  const shared = (variant: string) =>
    others.filter(
      ({ id }) => variantValue(library, variant, id) === variantValue(library, current, id),
    ).length;
  return variantsOf(library, setId)
    .filter((id) => variantValue(library, id, property) === value)
    .reduce<string | undefined>(
      (best, id) => (best === undefined || shared(id) > shared(best) ? id : best),
      undefined,
    );
}

/** Variants that cannot be told apart, so that an instance can only ever get the first of them. */
export function ambiguousVariants(library: ComponentLibrary, setId: string): string[] {
  const names = variantsOf(library, setId).map((id) => variantName(library, setId, id));
  return [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
}

/** Which kinds of property a layer can follow. */
export function propertyTypesFor(type: NodeType): LayerPropertyType[] {
  return [
    'BOOLEAN',
    ...(type === 'TEXT' ? (['TEXT'] as const) : []),
    ...(type === 'INSTANCE' ? (['INSTANCE_SWAP'] as const) : []),
  ];
}
