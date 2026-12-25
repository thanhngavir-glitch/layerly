import { splitId } from '@design-studio/document';
import type { SceneNode } from '@design-studio/scene';
import { useState } from 'react';
import { ActionButton } from '../../editor/ActionButton.js';
import { menuItems, runActionById } from '../../editor/menus.js';
import type { EditorSession } from '../../editor/session.js';
import { Icon } from '../../ui/Icon.js';
import { toggleMenu } from '../../ui/Menu.js';
import { describeChanges } from './component-changes.js';
import { ComponentPicker } from './ComponentPicker.js';
import { InstanceProperties } from './InstanceProperties.js';
import './components.css';

type SectionProps = { session: EditorSession; nodes: SceneNode[] };

const PROBLEMS = {
  removed: 'The main component was deleted. Its instances keep how it looked last.',
  plain: 'The main component is an ordinary layer now. Its instances go on following it.',
  missing: 'This component is not in the file. Swap it for another one.',
  cycle: 'Here the component would contain itself, so it is not shown. Swap it for another one.',
  'too-large': 'There are too many layers inside of each other to show this component here.',
};

/** Which component the selected instances show, and what they change about it. */
export function InstanceSection({ session, nodes }: SectionProps) {
  const { controller } = session;
  const { scene, commands } = controller;
  const [anchor, setAnchor] = useState<HTMLElement>();
  const ids = nodes.map(({ id }) => id);
  const shown = new Set(nodes.map(({ component }) => component!));
  const isMixed = shown.size > 1;
  const component = [...shown][0]!;
  const info = scene.components.info(component);
  const title = isMixed ? 'Mixed' : (info?.title ?? 'Unknown component');
  const state = isMixed ? undefined : commands.components.stateOf(component);
  const problem = nodes.find((node) => node.problem)?.problem ?? state;
  const optionButton = (id: string, label: string) => (
    <button className="btn btn--secondary" type="button" onClick={() => runActionById(session, id)}>
      {label}
    </button>
  );
  return (
    <section className="ps" aria-label="Instance">
      <div className="comp-card">
        <Icon name="diamond" />
        <button
          className="comp-card__swap"
          type="button"
          aria-label={`Swap instance: ${title}`}
          aria-haspopup="dialog"
          aria-expanded={Boolean(anchor)}
          data-tip="Swap instance"
          onClick={(event) => setAnchor(anchor ? undefined : event.currentTarget)}
        >
          <span>{title}</span>
          <Icon name="chevron-down" className="i--sm" />
        </button>
        <ActionButton session={session} id="go-to-component" icon="component" className="icon-btn" />
        <button
          className="icon-btn"
          type="button"
          aria-label="Instance options"
          aria-haspopup="menu"
          aria-expanded="false"
          data-tip="Instance options"
          onClick={(event) =>
            toggleMenu(
              event.currentTarget,
              menuItems(
                session,
                ...['go-to-component', 'restore-component', 'separator'],
                ...['reset-instance', 'detach-instance'],
              ),
              { placement: 'bottom-end' },
            )
          }
        >
          <Icon name="ellipsis" />
        </button>
      </div>
      {anchor && (
        <ComponentPicker
          session={session}
          title="Swap instance"
          anchor={anchor}
          isCurrent={({ id }) => !isMixed && (id === component || id === info?.setId)}
          problemOf={(each) =>
            commands.components.canSwap(ids, each.component)
              ? undefined
              : 'It contains the component that this instance is in'
          }
          onPick={(next) => commands.components.swap(ids, next.component)}
          onClose={() => setAnchor(undefined)}
        />
      )}
      {problem && (
        <div className="comp-warning" role="status">
          <Icon name="triangle-alert" />
          <p>{PROBLEMS[problem]}</p>
          {(state === 'removed' || state === 'plain') && (
            <div className="comp-warning__actions">
              {optionButton('restore-component', 'Restore')}
              {optionButton('detach-instance', 'Detach')}
            </div>
          )}
        </div>
      )}
      <InstanceProperties session={session} nodes={nodes} />
      <ChangeList session={session} nodes={nodes} />
    </section>
  );
}

/** For layers inside of an instance: what they belong to, and what is changed about them. */
export function InnerLayerSection({ session, nodes }: SectionProps) {
  const { controller } = session;
  const instances = [...new Set(nodes.map(({ id }) => splitId(id).instanceId))];
  const names = new Set(instances.map((id) => controller.scene.getNode(id)?.name));
  return (
    <section className="ps" aria-label="Inside instance">
      <div className="comp-card">
        <Icon name="diamond" />
        <button
          className="comp-card__swap"
          type="button"
          data-tip="Select the instance"
          onClick={() => {
            controller.selection.set(instances);
            session.focusCanvas();
          }}
        >
          <span>Part of {names.size === 1 ? [...names][0] : `${instances.length} instances`}</span>
        </button>
      </div>
      {/* An instance in an instance has a section of its own with its changes. */}
      {nodes[0]?.component === undefined && <ChangeList session={session} nodes={nodes} />}
    </section>
  );
}

function ChangeList({ session, nodes }: SectionProps) {
  const [node, ...others] = nodes;
  if (!node || others.length > 0) return null;
  const { commands } = session.controller;
  const { changes, unused } = describeChanges(session.controller, node.id);
  if (changes.length + unused.length === 0) return null;
  const row = (name: string, detail: string, keys: string[]) => (
    <li key={keys[0]} className="change">
      <span className="change__text">
        {name}
        <small>{detail}</small>
      </span>
      <button
        className="icon-btn"
        type="button"
        aria-label={`Reset ${detail.toLowerCase()} of ${name}`}
        data-tip="Reset"
        onClick={() => commands.components.resetChanges(node.id, keys)}
      >
        <Icon name="rotate-ccw" />
      </button>
    </li>
  );
  return (
    <>
      <div className="ps__label">Changes</div>
      <ul className="changes" aria-label="Changes">
        {changes.map(({ layer, label, keys }) => row(layer, label, keys))}
        {unused.length > 0 && row('Layers that are not here', 'Kept changes', unused)}
      </ul>
      {changes.length > 1 && (
        <button
          className="btn btn--secondary panel-btn"
          type="button"
          onClick={() => runActionById(session, 'reset-instance')}
        >
          Reset all changes
        </button>
      )}
    </>
  );
}
