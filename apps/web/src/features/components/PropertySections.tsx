import {
  ambiguousVariants,
  propertyTypesFor,
  REFERENCES,
  valuesOf,
  variantValue,
  type LayerPropertyType,
  type PropertyDefinition,
  type SceneNode,
} from '@design-studio/scene';
import { runActionById } from '../../editor/menus.js';
import type { EditorSession } from '../../editor/session.js';
import { Icon, type IconName } from '../../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../../ui/Menu.js';
import { TextField } from './TextField.js';
import './components.css';

type SectionProps = { session: EditorSession; node: SceneNode };

const ICONS: Record<PropertyDefinition['type'], IconName> = {
  VARIANT: 'diamond',
  BOOLEAN: 'eye',
  TEXT: 'type',
  INSTANCE_SWAP: 'component',
};
const TYPES: Record<LayerPropertyType, string> = {
  BOOLEAN: 'Show or hide this layer',
  TEXT: 'Text of this layer',
  INSTANCE_SWAP: 'Component of this instance',
};

/** The properties of a component or a set, and the variants. */
export function PropertiesSection({ session, node }: SectionProps) {
  const { scene, commands } = session.controller;
  const { properties } = commands;
  const isSet = node.type === 'COMPONENT_SET';
  const definitions = isSet
    ? node.children[0]
      ? properties.of(node.children[0])
      : []
    : properties.of(node.id);
  const same = isSet ? ambiguousVariants(scene.components, node.id) : [];
  return (
    <section className="ps" aria-label="Properties">
      <div className="ps__head">
        <span className="ps__title">Properties</span>
        {isSet && (
          <button
            className="icon-btn"
            type="button"
            aria-label="Add variant property"
            data-tip="Add variant property"
            onClick={() => properties.addVariantProperty(node.id)}
          >
            <Icon name="plus" />
          </button>
        )}
      </div>
      {definitions.map((each) => (
        <Definition key={each.id} session={session} owner={node.id} definition={each} />
      ))}
      {!isSet && definitions.length === 0 && (
        <p className="ps__hint">
          Select a layer in this component to let instances change its text or hide it.
        </p>
      )}
      {same.length > 0 && (
        <div className="comp-warning" role="status">
          <Icon name="triangle-alert" />
          <p>
            Several variants are “{same[0]}”. Give each one other values, so that instances can choose
            between them.
          </p>
        </div>
      )}
      <button
        className="btn btn--secondary panel-btn"
        type="button"
        onClick={() => runActionById(session, 'add-variant')}
      >
        Add variant
      </button>
    </section>
  );
}

function Definition({
  session,
  owner,
  definition: { id, name, type },
}: {
  session: EditorSession;
  owner: string;
  definition: PropertyDefinition;
}) {
  const { scene, commands } = session.controller;
  const { properties } = commands;
  const values = type === 'VARIANT' ? valuesOf(scene.components, owner, id) : [];
  return (
    <div className="prop" role="group" aria-label={name}>
      <div className="prop__head">
        <Icon name={ICONS[type]} />
        <TextField
          label="Property name"
          value={name}
          onCommit={(next) => properties.renameProperty(owner, id, next)}
        />
        <button
          className="icon-btn"
          type="button"
          aria-label={`Delete property ${name}`}
          data-tip="Delete property"
          onClick={() => properties.deleteProperty(owner, id)}
        >
          <Icon name="minus" />
        </button>
      </div>
      {values.map((value) => (
        <div key={value} className="prop__value">
          <TextField
            label={`Value ${value}`}
            value={value}
            onCommit={(next) => properties.renameValue(owner, id, value, next)}
          />
        </div>
      ))}
    </div>
  );
}

/** Which of the variants this one is. */
export function VariantSection({ session, node }: SectionProps) {
  const { scene, commands } = session.controller;
  const { properties } = commands;
  const set = node.parentId!;
  const definitions = properties.of(node.id).filter(({ type }) => type === 'VARIANT');
  return (
    <section className="ps" aria-label="Variant">
      <div className="ps__head">
        <span className="ps__title">Variant of {scene.getNode(set)?.name}</span>
      </div>
      {definitions.map(({ id, name }) => {
        const value = variantValue(scene.components, node.id, id);
        return (
          <div key={id} className="prop-row">
            <span className="k">{name}</span>
            <TextField
              label={name}
              value={value}
              onCommit={(next) => properties.setValue([node.id], id, next)}
            />
            <button
              className="icon-btn"
              type="button"
              aria-label={`Values of ${name}`}
              aria-haspopup="menu"
              aria-expanded="false"
              onClick={(event) =>
                toggleMenu(
                  event.currentTarget,
                  valuesOf(scene.components, set, id).map((each) => ({
                    label: each,
                    checked: each === value,
                    run: () => properties.setValue([node.id], id, each),
                  })),
                  { placement: 'bottom-end' },
                )
              }
            >
              <Icon name="chevron-down" />
            </button>
          </div>
        );
      })}
      <button
        className="btn btn--secondary panel-btn"
        type="button"
        onClick={() => runActionById(session, 'add-variant')}
      >
        Add variant
      </button>
    </section>
  );
}

/** What instances can change about a layer without looking for it inside of them. */
export function LayerPropertySection({ session, node }: SectionProps) {
  const { properties } = session.controller.commands;
  const { scene } = session.controller;
  const owner = properties.ownerFor(node.id);
  const component = scene.components.componentOf(node.id);
  if (!owner || !component) return null;
  const definitions = properties.of(component);
  const references = node.properties.propertyReferences ?? {};
  const types = propertyTypesFor(node.type);
  const followed = types.flatMap((type) => {
    const definition = definitions.find(({ id }) => id === references[REFERENCES[type]]);
    return definition ? [{ type, definition }] : [];
  });
  const open = types.filter((type) => !followed.some((each) => each.type === type));
  const items = open.flatMap((type): MenuItem[] => [
    { heading: TYPES[type] },
    ...definitions
      .filter((each) => each.type === type)
      .map(({ id, name }) => ({ label: name, run: () => void properties.follow(node.id, type, id) })),
    { label: 'New property', icon: 'plus', run: () => void properties.follow(node.id, type) },
  ]);
  return (
    <section
      className={`ps${followed.length === 0 ? ' is-empty' : ''}`}
      aria-label="Component properties"
    >
      <div className="ps__head">
        <span className="ps__title">Component properties</span>
        {items.length > 0 && (
          <button
            className="icon-btn"
            type="button"
            aria-label="Add component property"
            aria-haspopup="menu"
            aria-expanded="false"
            data-tip="Let instances change this layer"
            onClick={(event) => toggleMenu(event.currentTarget, items, { placement: 'bottom-end' })}
          >
            <Icon name="plus" />
          </button>
        )}
      </div>
      {followed.map(({ type, definition: { id, name } }) => (
        <div key={type} className="prop__head">
          <Icon name={ICONS[type]} />
          <TextField
            label="Property name"
            value={name}
            onCommit={(next) => properties.renameProperty(owner, id, next)}
          />
          <button
            className="icon-btn"
            type="button"
            aria-label={`Stop following ${name}`}
            data-tip="Stop following this property"
            onClick={() => properties.unfollow(node.id, type)}
          >
            <Icon name="minus" />
          </button>
        </div>
      ))}
    </section>
  );
}
