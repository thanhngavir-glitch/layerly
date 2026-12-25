import type { PropertyDefinition, SceneNode } from '@design-studio/scene';
import { useState } from 'react';
import type { EditorSession } from '../../editor/session.js';
import { Icon } from '../../ui/Icon.js';
import { toggleMenu } from '../../ui/Menu.js';
import { ComponentPicker } from './ComponentPicker.js';
import { TextField } from './TextField.js';

/** What the component lets its instances choose. */
export function InstanceProperties({ session, nodes }: { session: EditorSession; nodes: SceneNode[] }) {
  const { scene, commands } = session.controller;
  const { properties } = commands;
  const owners = new Set(
    nodes.map(({ component }) => scene.components.info(component!)?.setId ?? component),
  );
  if (owners.size > 1) return null;
  return (
    <>
      {properties
        .of(nodes[0]!.component!)
        .filter((each) => nodes.some(({ id }) => properties.valueFor(id, each) !== undefined))
        .map((each) => (
          <Property key={each.id} session={session} nodes={nodes} definition={each} />
        ))}
    </>
  );
}

type PropertyProps = { session: EditorSession; nodes: SceneNode[]; definition: PropertyDefinition };

function Property({ session, nodes, definition }: PropertyProps) {
  const { scene, commands } = session.controller;
  const { properties } = commands;
  const { id, name, type } = definition;
  const [anchor, setAnchor] = useState<HTMLElement>();
  const ids = nodes.map((node) => node.id);
  const values = new Set(ids.map((each) => properties.valueFor(each, definition)));
  const value = values.size === 1 ? [...values][0] : undefined;
  const choose = (next: string | boolean) => properties.choose(ids, id, next);
  if (type === 'BOOLEAN')
    return (
      <div className="prop-row">
        <span className="k">{name}</span>
        <input
          className="switch"
          type="checkbox"
          role="switch"
          aria-label={name}
          checked={value === true}
          onChange={() => choose(value !== true)}
        />
      </div>
    );
  if (type === 'TEXT')
    return (
      <div className="prop-row">
        <span className="k">{name}</span>
        <TextField label={name} value={value as string | undefined} onCommit={choose} />
      </div>
    );
  const isSwap = type === 'INSTANCE_SWAP';
  const component = isSwap && typeof value === 'string' ? scene.components.info(value) : undefined;
  const shown = value === undefined ? 'Mixed' : isSwap ? (component?.title ?? 'Unknown') : String(value);
  return (
    <div className="prop-row">
      <span className="k">{name}</span>
      <button
        className="select"
        type="button"
        aria-label={`${name}: ${shown}`}
        aria-haspopup={isSwap ? 'dialog' : 'menu'}
        aria-expanded={isSwap ? Boolean(anchor) : 'false'}
        onClick={(event) => {
          if (isSwap) return setAnchor(anchor ? undefined : event.currentTarget);
          const options = properties.valuesFor(ids[0]!, id);
          toggleMenu(
            event.currentTarget,
            options.map((each) => ({ label: each, checked: each === value, run: () => choose(each) })),
          );
        }}
      >
        <span>{shown}</span>
        <Icon name="chevron-down" />
      </button>
      {anchor && (
        <ComponentPicker
          session={session}
          title={name}
          anchor={anchor}
          isCurrent={(each) => each.id === value || each.id === component?.setId}
          problemOf={(each) =>
            properties.canChoose(ids, id, each.component)
              ? undefined
              : 'It contains the component that it would be in'
          }
          onPick={(each) => choose(each.component)}
          onClose={() => setAnchor(undefined)}
        />
      )}
    </div>
  );
}
