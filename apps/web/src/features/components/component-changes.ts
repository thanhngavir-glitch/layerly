import { joinId, splitId } from '@design-studio/document';
import type { EditorController } from '@design-studio/editor-engine';

/** One thing that an instance does differently than its component. */
export type ComponentChange = { layer: string; label: string; keys: string[] };

const LABELS: Record<string, string> = {
  characters: 'Text',
  styledRanges: 'Text',
  textStyle: 'Text style',
  fills: 'Fill',
  strokes: 'Stroke',
  effects: 'Effects',
  opacity: 'Opacity',
  visible: 'Visibility',
  locked: 'Lock',
  cornerRadius: 'Corner radius',
  cornerRadii: 'Corner radius',
  clipContent: 'Clip content',
  blendMode: 'Blend mode',
  componentRef: 'Component',
  size: 'Size',
};

/**
 * What an instance, or a layer in it, changes. What is kept for layers that the component does not
 * have is listed apart, because it shows up again with a component that does have them.
 */
export function describeChanges(
  { scene, commands }: EditorController,
  id: string,
): { changes: ComponentChange[]; unused: string[] } {
  const { instanceId } = splitId(id);
  const found = new Map<string, ComponentChange>();
  const unused: string[] = [];
  for (const { key, path, kind, name } of commands.components.changesFor(id)) {
    const node = path === undefined ? undefined : scene.getNode(joinId(instanceId, path));
    if (!node) {
      unused.push(key);
      continue;
    }
    const property =
      kind === 'component' && node.component !== undefined
        ? commands.properties.of(node.component).find((each) => each.id === name)
        : undefined;
    // What was chosen for a property that this component does not have is kept for the ones that do.
    if (kind === 'component' && !property) {
      unused.push(key);
      continue;
    }
    const label = property?.name ?? LABELS[name.split('.')[0]!] ?? name;
    const place = `${path}\n${label}`;
    const known = found.get(place);
    if (known) known.keys.push(key);
    else found.set(place, { layer: node.name, label, keys: [key] });
  }
  return { changes: [...found.values()], unused };
}
