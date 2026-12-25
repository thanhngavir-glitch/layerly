import type { NodeProperties } from '@design-studio/document';
import type { EditorController } from '@design-studio/editor-engine';
import type { SceneNode } from '@design-studio/scene';
import { Icon } from '../../ui/Icon.js';
import { toggleMenu } from '../../ui/Menu.js';

type Constraints = NodeProperties['constraints'];
const LABELS: Record<keyof Constraints, [Constraints['horizontal'], string][]> = {
  horizontal: [
    ['MIN', 'Left'],
    ['MAX', 'Right'],
    ['STRETCH', 'Left and right'],
    ['CENTER', 'Center'],
    ['SCALE', 'Scale'],
  ],
  vertical: [
    ['MIN', 'Top'],
    ['MAX', 'Bottom'],
    ['STRETCH', 'Top and bottom'],
    ['CENTER', 'Center'],
    ['SCALE', 'Scale'],
  ],
};

/** What layers of a component hold on to in an instance of another size. */
export function ConstraintsSection({
  controller,
  nodes,
}: {
  controller: EditorController;
  nodes: SceneNode[];
}) {
  const { scene, commands } = controller;
  const isHeld = ({ id, parentId }: SceneNode) => {
    const component = scene.components.componentOf(id);
    return component !== undefined && component !== id && scene.getNode(parentId!)?.type !== 'GROUP';
  };
  if (!nodes.every(isHeld)) return null;
  const ids = nodes.map(({ id }) => id);
  const select = (side: keyof Constraints, title: string) => {
    const values = new Set(nodes.map(({ properties }) => properties.constraints[side]));
    const value = values.size === 1 ? [...values][0] : undefined;
    const shown = LABELS[side].find(([each]) => each === value)?.[1] ?? 'Mixed';
    return (
      <button
        className="select"
        type="button"
        aria-label={`${title}: ${shown}`}
        aria-haspopup="menu"
        aria-expanded="false"
        onClick={(event) =>
          toggleMenu(
            event.currentTarget,
            LABELS[side].map(([each, label]) => ({
              label,
              checked: each === value,
              run: () =>
                commands.edit(ids, ({ properties }) => ({
                  constraints: { ...properties.constraints, [side]: each },
                })),
            })),
          )
        }
      >
        <span>{shown}</span>
        <Icon name="chevron-down" />
      </button>
    );
  };
  return (
    <section className="ps" aria-label="Constraints">
      <div className="ps__head">
        <span className="ps__title">Constraints</span>
      </div>
      <div className="ps__row ps__row--2 constraints">
        {select('horizontal', 'Horizontal constraint')}
        {select('vertical', 'Vertical constraint')}
      </div>
    </section>
  );
}
