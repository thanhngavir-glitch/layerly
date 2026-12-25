import type { SceneGraph } from '@design-studio/scene';
import { searchKey } from '../../ui/search-key.js';

export type LocalComponent = {
  /** The component, or the set when there are several variants of it. */
  id: string;
  /** What is shown and placed. For a set this is its first variant. */
  component: string;
  name: string;
};

/** The components of the file by name, without the ones that are only a variant of another. */
export function localComponents({ components }: SceneGraph, query = ''): LocalComponent[] {
  const text = searchKey(query);
  return components
    .ids()
    .flatMap((id): LocalComponent[] => {
      const master = components.master(id);
      if (!master || components.info(id)?.setId) return [];
      const component = master.type === 'COMPONENT_SET' ? master.children[0] : id;
      return component === undefined ? [] : [{ id, component, name: master.properties.name }];
    })
    .filter(({ name }) => searchKey(name).includes(text))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id));
}
