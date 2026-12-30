import { isInsideInstance, type NodeProperties, type NodeType } from '@design-studio/document';
import {
  CommandBus,
  formatKeys,
  Signal,
  solidPaint,
  strokeOf,
  type EditorController,
} from '@design-studio/editor-engine';
import type { Size } from '@design-studio/geometry';
import type { SceneNode } from '@design-studio/scene';
import type { ReactNode } from 'react';
import {
  ConstraintsSection,
  InnerLayerSection,
  InstanceSection,
  LayerPropertySection,
  PropertiesSection,
  VariantSection,
} from '../features/components/index.js';
import { isScene, PlaneSection } from '../features/plane/index.js';
import { WordsSection } from '../features/psd-design/index.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu } from '../ui/Menu.js';
import { NumberField } from '../ui/NumberField.js';
import { useSignal } from '../ui/use-signal.js';
import {
  commonStyle,
  editedRange,
  styleTexts,
  TextResizing,
  TypographySection,
} from './TextSection.js';
import { ActionButton } from './ActionButton.js';
import { ExportSection } from './export/ExportSection.js';
import { layerItems, menuItems } from './menus.js';
import { PaintRow } from './PaintRow.js';
import type { EditorSession } from './session.js';
import { VectorPointSection } from './VectorPointSection.js';

const TYPE_NAMES: Partial<Record<NodeType, string>> = {
  RECTANGLE: 'Rectangle',
  ELLIPSE: 'Ellipse',
  POLYGON: 'Polygon',
  STAR: 'Star',
  LINE: 'Line',
  FRAME: 'Frame',
  SECTION: 'Section',
  GROUP: 'Group',
  TEXT: 'Text',
  VECTOR: 'Vector',
  COMPONENT: 'Component',
  COMPONENT_SET: 'Component set',
  INSTANCE: 'Instance',
};
const FRAMES = ['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE'] as const;
const WITH_FILL = new Set<NodeType>([
  ...FRAMES,
  ...(['SECTION', 'RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'VECTOR'] as const),
]);
const WITH_CLIP = new Set<NodeType>(FRAMES);
const WITH_TEXT = new Set<NodeType>(['TEXT']);
const WITH_CORNERS = new Set<NodeType>([...FRAMES, 'SECTION', 'RECTANGLE']);
const STROKE_POSITIONS = [
  ['INSIDE', 'Inside'],
  ['CENTER', 'Center'],
  ['OUTSIDE', 'Outside'],
] as const;

/** The value all the layers share, or undefined when they differ. */
function common<T>(nodes: readonly SceneNode[], read: (node: SceneNode) => T): T | undefined {
  const [first, ...rest] = nodes.map(read);
  const text = JSON.stringify(first);
  return rest.every((value) => JSON.stringify(value) === text) ? first : undefined;
}

export function DesignPanel({ session }: { session: EditorSession }) {
  const { controller } = session;
  useSignal(controller.revision);
  useSignal(controller.selection);
  useSignal(controller.modes);
  useSignal(session.psd.open);
  useTextSelection(controller);
  const nodes = controller.selectedNodes();
  if (nodes.length === 0) return <PagePanel session={session} />;
  const { vectorEditing } = controller;
  if (vectorEditing)
    return (
      <div key={vectorEditing.nodeId}>
        <SelectionName session={session} nodes={nodes} editing="Vector · editing" />
        <VectorPointSection controller={controller} editing={vectorEditing} mac={session.mac} />
        <FillSection controller={controller} nodes={nodes} />
        <StrokeSection controller={controller} nodes={nodes} />
      </div>
    );
  const allHave = (types: ReadonlySet<NodeType>) => nodes.every(({ type }) => types.has(type));
  /** Where these layers are, how large they are and what shape they have is up to the component. */
  const isInner = nodes.some(({ id }) => isInsideInstance(id));
  const only = nodes.length === 1 ? nodes[0] : undefined;
  const variantSet = only && controller.commands.properties.setOf(only.id);
  return (
    // A new selection starts with fresh fields.
    <div key={nodes.map(({ id }) => id).join()}>
      <SelectionName session={session} nodes={nodes} />
      {only && (
        <PlaneSection
          links={session.planeLinks}
          nodeId={only.id}
          name={only.name}
          canLink={isScene(controller.store, only.id)}
        />
      )}
      {only && <WordsSection session={session} node={only.id} />}
      {isInner && <InnerLayerSection session={session} nodes={nodes} />}
      {nodes.every(({ component }) => component !== undefined) && (
        <InstanceSection session={session} nodes={nodes} />
      )}
      {only && variantSet && <VariantSection session={session} node={only} />}
      {only && !variantSet && (only.type === 'COMPONENT' || only.type === 'COMPONENT_SET') && (
        <PropertiesSection session={session} node={only} />
      )}
      {only && !isInner && <LayerPropertySection session={session} node={only} />}
      {!isInner && (
        <>
          <PositionSection session={session} nodes={nodes} />
          <ConstraintsSection controller={controller} nodes={nodes} />
          <LayoutSection session={session} nodes={nodes} canClip={allHave(WITH_CLIP)} />
        </>
      )}
      <AppearanceSection
        session={session}
        nodes={nodes}
        hasCorners={allHave(WITH_CORNERS)}
        isInner={isInner}
      />
      {allHave(WITH_TEXT) && <TypographySection controller={controller} nodes={nodes} />}
      {allHave(WITH_TEXT) && <TextFillSection controller={controller} nodes={nodes} />}
      {allHave(WITH_FILL) && <FillSection controller={controller} nodes={nodes} />}
      {nodes.every(({ type }) => WITH_FILL.has(type) || type === 'LINE') && (
        <StrokeSection controller={controller} nodes={nodes} />
      )}
      {!isInner && (
        <ExportSection
          session={session}
          nodes={nodes}
          settings={common(nodes, (node) => node.properties.exportSettings)}
        />
      )}
    </div>
  );
}

const NO_SELECTION = new Signal<unknown>(undefined);
/** Shows the panel again when other characters are selected. */
function useTextSelection(controller: EditorController): void {
  useSignal<unknown>(controller.textEditing?.selection ?? NO_SELECTION);
}

function PagePanel({ session: { controller } }: { session: EditorSession }) {
  const page = controller.pageId ? controller.scene.getNode(controller.pageId) : undefined;
  if (!page) return null;
  const paint = page.properties.fills[0];
  const set = (fills: NodeProperties['fills']) =>
    controller.commands.update(page.id, 'fills', fills);
  const shown =
    paint ??
    (document.documentElement.dataset.theme === 'light'
      ? solidPaint(0xf5 / 255, 0xf5 / 255, 0xf5 / 255)
      : solidPaint(0x1f / 255, 0x1f / 255, 0x1f / 255));
  return (
    <section className="ps" aria-label="Page">
      <div className="ps__head">
        <span className="ps__title">Page</span>
      </div>
      <PaintRow
        controller={controller}
        label="Page background"
        paint={shown}
        onChange={(next) => set([next])}
        onRemove={paint && (() => set([]))}
      />
    </section>
  );
}

type SectionProps = { controller: EditorController; nodes: SceneNode[] };
type SessionProps = { session: EditorSession; nodes: SceneNode[] };

function SelectionName({ session, nodes, editing }: SessionProps & { editing?: string }) {
  const type = common(nodes, (node) => node.type);
  const isArrow = nodes.every(
    (node) => node.type === 'LINE' && node.properties.strokes.some(({ cap }) => cap !== 'NONE'),
  );
  const ownName = isArrow ? 'Arrow' : ((type && TYPE_NAMES[type]) ?? 'Layer');
  const isPsdText =
    session.psd.state.value && nodes.every(({ properties: { psdLayer } }) => psdLayer?.texts);
  const { components, properties } = session.controller.commands;
  const ids = nodes.map(({ id }) => id);
  const canCreate = components.canCreate(ids);
  const canCombine = properties.canCombine(ids);
  const isVariant = nodes.every(({ id }) => properties.setOf(id) !== undefined);
  const name = isVariant ? 'Variant' : isPsdText ? 'Text' : ownName;
  const isComponent = type === 'COMPONENT' || type === 'COMPONENT_SET' || type === 'INSTANCE';
  return (
    <div className={`selection-name${isComponent ? ' is-component' : ''}`}>
      <span className="selection-name__text can-mark">
        {editing ?? (nodes.length === 1 ? name : `${nodes.length} layers`)}
      </span>
      {canCreate && !editing && nodes.length === 1 && (
        <ActionButton
          session={session}
          id="create-component"
          icon="component"
          className="icon-btn"
        />
      )}
      {(canCreate || canCombine) && nodes.length > 1 && (
        <button
          className="icon-btn"
          type="button"
          aria-label="Create component options"
          aria-haspopup="menu"
          aria-expanded="false"
          data-tip="Create component"
          onClick={(event) =>
            toggleMenu(
              event.currentTarget,
              menuItems(
                session,
                ...(canCreate ? ['create-component', 'create-components'] : []),
                ...(canCombine ? ['combine-variants'] : []),
              ),
              { placement: 'bottom-end' },
            )
          }
        >
          <Icon name="component" />
        </button>
      )}
      <button
        className="icon-btn"
        type="button"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded="false"
        data-tip="More actions"
        onClick={(event) =>
          toggleMenu(event.currentTarget, layerItems(session), { placement: 'bottom-end' })
        }
      >
        <Icon name="ellipsis" />
      </button>
    </div>
  );
}

/** Dragging a label changes the value many times in one undo step. */
function scrubbing({ commands }: EditorController) {
  return {
    onScrubStart: () => commands.beginGesture(),
    onScrubEnd: () => commands.endGesture(),
  };
}

function PositionSection({ session, nodes }: SessionProps) {
  const { controller } = session;
  const { commands } = controller;
  const ids = nodes.map((node) => node.id);
  const box = (key: 'x' | 'y') => common(nodes, (node) => CommandBus.boxInParent(node)[key]);
  return (
    <section className="ps" aria-label="Position">
      <div className="ps__head">
        <span className="ps__title">Position</span>
      </div>
      <div className="ps__label">Alignment</div>
      <div className="ps__row ps__row--align">
        <div className="seg" role="group" aria-label="Horizontal alignment">
          <ActionButton session={session} id="align-left" icon="align-start-vertical" />
          <ActionButton session={session} id="align-center" icon="align-center-vertical" />
          <ActionButton session={session} id="align-right" icon="align-end-vertical" />
        </div>
        <div className="seg" role="group" aria-label="Vertical alignment">
          <ActionButton session={session} id="align-top" icon="align-start-horizontal" />
          <ActionButton session={session} id="align-middle" icon="align-center-horizontal" />
          <ActionButton session={session} id="align-bottom" icon="align-end-horizontal" />
        </div>
      </div>
      <div className="ps__label">Position</div>
      <div className="ps__row">
        <NumberField
          label="X position"
          lead="X"
          value={box('x')}
          onCommit={(x) => commands.setPosition(ids, { x })}
          {...scrubbing(controller)}
        />
        <NumberField
          label="Y position"
          lead="Y"
          value={box('y')}
          onCommit={(y) => commands.setPosition(ids, { y })}
          {...scrubbing(controller)}
        />
        <span />
      </div>
      <div className="ps__label">Rotation</div>
      <div className="ps__row">
        <NumberField
          label="Rotation"
          lead={<Icon name="rotate-cw" />}
          suffix="°"
          value={common(nodes, (node) => node.properties.transform.rotation)}
          disabled={session.psd.whyFixed(ids) !== undefined}
          onCommit={(degrees) => commands.setRotation(ids, degrees)}
          {...scrubbing(controller)}
        />
        <div className="pair">
          <ActionButton session={session} id="rotate-90" icon="rotate-cw" className="icon-btn" />
          {/* Lucide names these icons after the axis, not after the direction. */}
          <ActionButton
            session={session}
            id="flip-horizontal"
            icon="flip-vertical-2"
            className="icon-btn"
          />
          <ActionButton
            session={session}
            id="flip-vertical"
            icon="flip-horizontal-2"
            className="icon-btn"
          />
        </div>
        <span />
      </div>
    </section>
  );
}

function LayoutSection({ session, nodes, canClip }: SessionProps & { canClip: boolean }) {
  const { controller } = session;
  const { commands } = controller;
  const ids = nodes.map((node) => node.id);
  const whyFixed = session.psd.whyFixed(ids);
  const isLocked = nodes.every((node) => node.properties.lockAspectRatio);
  const clips = common(nodes, (node) => node.properties.clipContent);
  const size = (key: 'width' | 'height') =>
    common(nodes, (node) => CommandBus.boxInParent(node)[key]);
  const least = nodes.every((node) => node.type === 'LINE') ? 0 : 1;
  return (
    <section className="ps" aria-label="Layout">
      <div className="ps__head">
        <span className="ps__title">Layout</span>
      </div>
      <div className="ps__label">Dimensions</div>
      <div className="ps__row">
        <NumberField
          label="Width"
          lead="W"
          min={least}
          disabled={whyFixed !== undefined}
          value={size('width')}
          onCommit={(width) => commands.setSize(ids, { width }, isLocked)}
          {...scrubbing(controller)}
        />
        <NumberField
          label="Height"
          lead="H"
          min={least}
          disabled={whyFixed !== undefined}
          value={size('height')}
          onCommit={(height) => commands.setSize(ids, { height }, isLocked)}
          {...scrubbing(controller)}
        />
        <button
          className="icon-btn"
          type="button"
          aria-pressed={isLocked}
          aria-label="Lock aspect ratio"
          data-tip="Lock aspect ratio"
          onClick={() => controller.toggleRatioLock()}
        >
          <Icon name="link-2" />
        </button>
      </div>
      {whyFixed && <p className="ps__hint">{whyFixed}</p>}
      {nodes.every(({ type }) => type === 'TEXT') && (
        <TextResizing controller={controller} nodes={nodes} />
      )}
      {canClip && (
        <div className="ps__row ps__row--full">
          <label className="check">
            <input
              type="checkbox"
              checked={clips ?? false}
              ref={(input) => {
                if (input) input.indeterminate = clips === undefined;
              }}
              onChange={() => commands.edit(ids, () => ({ clipContent: !clips }))}
            />
            Clip content
          </label>
        </div>
      )}
    </section>
  );
}

function AppearanceSection({
  session,
  nodes,
  hasCorners,
  isInner,
}: SessionProps & { hasCorners: boolean; isInner: boolean }) {
  const { controller } = session;
  const { commands } = controller;
  const ids = nodes.map((node) => node.id);
  const opacity = common(nodes, (node) => node.properties.opacity);
  const isHidden = nodes.every((node) => !node.properties.visible);
  const hasPoints = !isInner && nodes.every(({ type }) => type === 'POLYGON' || type === 'STAR');
  const isStar = !isInner && nodes.every(({ type }) => type === 'STAR');
  const ratio = common(nodes, (node) => node.properties.innerRadiusRatio);
  let second: ReactNode = <span />;
  if (hasCorners)
    second = (
      <NumberField
        label="Corner radius"
        lead={<Icon name="square-round-corner" />}
        min={0}
        value={common(nodes, (node) => node.properties.cornerRadius)}
        onCommit={(cornerRadius) =>
          commands.edit(ids, () => ({ cornerRadius, cornerRadii: [0, 0, 0, 0] }))
        }
        {...scrubbing(controller)}
      />
    );
  else if (hasPoints)
    second = (
      <NumberField
        label="Point count"
        lead={<Icon name="triangle" />}
        min={3}
        max={60}
        decimals={0}
        value={common(nodes, (node) => node.properties.sides)}
        onCommit={(sides) => commands.edit(ids, () => ({ sides: Math.round(sides) }))}
        {...scrubbing(controller)}
      />
    );
  return (
    <section className="ps" aria-label="Appearance">
      <div className="ps__head">
        <span className="ps__title">Appearance</span>
        <button
          className="icon-btn"
          type="button"
          aria-label={isHidden ? 'Show layer' : 'Hide layer'}
          data-tip={isHidden ? 'Show' : 'Hide'}
          data-keys={formatKeys('⇧⌘H', session.mac)}
          onClick={() => commands.toggleVisible(ids)}
        >
          <Icon name={isHidden ? 'eye-off' : 'eye'} />
        </button>
      </div>
      <div className="ps__row ps__row--labels">
        <span>Opacity</span>
        <span>{hasCorners ? 'Corner radius' : hasPoints ? 'Points' : ''}</span>
        <span />
      </div>
      <div className="ps__row">
        <NumberField
          label="Opacity"
          lead={<Icon name="blend" />}
          suffix="%"
          min={0}
          max={100}
          decimals={0}
          value={opacity === undefined ? undefined : opacity * 100}
          onCommit={(percent) => commands.edit(ids, () => ({ opacity: percent / 100 }))}
          {...scrubbing(controller)}
        />
        {second}
        <span />
      </div>
      {isStar && (
        <div className="ps__row ps__row--spaced">
          <NumberField
            label="Inner radius"
            lead={<Icon name="star" />}
            suffix="%"
            min={1}
            max={100}
            value={ratio === undefined ? undefined : ratio * 100}
            onCommit={(percent) => commands.edit(ids, () => ({ innerRadiusRatio: percent / 100 }))}
            {...scrubbing(controller)}
          />
          <span />
          <span />
        </div>
      )}
    </section>
  );
}

function PaintSectionHead({
  title,
  isEmpty,
  onAdd,
}: {
  title: 'Fill' | 'Stroke';
  isEmpty: boolean;
  onAdd: () => void;
}) {
  const label = `Add ${title.toLowerCase()}`;
  return (
    <div className="ps__head" onClick={() => isEmpty && onAdd()}>
      <span className="ps__title">{title}</span>
      <button
        className="icon-btn"
        type="button"
        aria-label={label}
        data-tip={label}
        onClick={(event) => {
          event.stopPropagation();
          onAdd();
        }}
      >
        <Icon name="plus" />
      </button>
    </div>
  );
}

function replaceAt<T>(list: readonly T[], index: number, next?: T): T[] {
  return list.flatMap((item, at) => (at !== index ? [item] : next === undefined ? [] : [next]));
}

function FillSection({ controller, nodes }: SectionProps) {
  const ids = nodes.map((node) => node.id);
  return (
    <FillList
      controller={controller}
      fills={common(nodes, (node) => node.properties.fills)}
      box={nodes[0]!.box}
      set={(fills) => controller.commands.edit(ids, () => ({ fills }))}
    />
  );
}

/** The colour of the selected characters, or of the whole text. */
function TextFillSection({ controller, nodes }: SectionProps) {
  return (
    <FillList
      controller={controller}
      fills={commonStyle(nodes, 'fills', editedRange(controller))}
      set={(fills) => styleTexts({ controller, nodes }, { fills })}
    />
  );
}

type FillListProps = {
  controller: EditorController;
  fills: NodeProperties['fills'] | undefined;
  box?: Size;
  set: (fills: NodeProperties['fills']) => void;
};

function FillList({ controller, fills, box, set }: FillListProps) {
  const isEmpty = fills?.length === 0;
  return (
    <section className={`ps${isEmpty ? ' is-empty' : ''}`} aria-label="Fill">
      <PaintSectionHead
        title="Fill"
        isEmpty={isEmpty}
        onAdd={() =>
          set([...(fills ?? []), fills?.length ? solidPaint(0, 0, 0, 0.2) : solidPaint(0.77, 0.77, 0.77)])
        }
      />
      {!fills && <p className="ps__hint">Click + to replace mixed content</p>}
      {/* The last paint is on top, so it comes first in the list. */}
      {fills
        ?.map((paint, index) => (
          <PaintRow
            key={index}
            controller={controller}
            label="Fill"
            paint={paint}
            box={box}
            onChange={(next) => set(replaceAt(fills, index, next))}
            onRemove={() => set(replaceAt(fills, index))}
          />
        ))
        .reverse()}
    </section>
  );
}

function StrokeSection({ controller, nodes }: SectionProps) {
  const { commands } = controller;
  const ids = nodes.map((node) => node.id);
  const isLine = nodes.every((node) => node.type === 'LINE');
  const strokes = common(nodes, (node) => node.properties.strokes);
  const stroke = strokes?.[0];
  const set = (change: Partial<NodeProperties['strokes'][number]>) =>
    commands.edit(ids, ({ properties }) => ({
      strokes: properties.strokes.map((old, index) => (index === 0 ? { ...old, ...change } : old)),
    }));
  const setPaints = (paints: NodeProperties['strokes'][number]['paints']) => {
    if (paints.length > 0) set({ paints });
    else commands.edit(ids, () => ({ strokes: [] }));
  };
  const isEmpty = strokes?.length === 0;
  const position = STROKE_POSITIONS.find(([value]) => value === stroke?.align)?.[1] ?? 'Mixed';
  return (
    <section className={`ps${isEmpty ? ' is-empty' : ''}`} aria-label="Stroke">
      <PaintSectionHead
        title="Stroke"
        isEmpty={isEmpty}
        onAdd={() => {
          const paint = solidPaint(0, 0, 0);
          if (stroke) setPaints([...stroke.paints, paint]);
          else
            commands.edit(ids, () => ({
              strokes: [strokeOf(paint, 1, isLine ? { align: 'CENTER' } : {})],
            }));
        }}
      />
      {!strokes && <p className="ps__hint">Click + to replace mixed content</p>}
      {stroke?.paints
        .map((paint, index) => (
          <PaintRow
            key={index}
            controller={controller}
            label="Stroke"
            paint={paint}
            box={nodes[0]!.box}
            onChange={(next) => setPaints(replaceAt(stroke.paints, index, next))}
            onRemove={() => setPaints(replaceAt(stroke.paints, index))}
          />
        ))
        .reverse()}
      {stroke && (
        <>
          <div className="ps__row ps__row--labels">
            <span>{isLine ? 'Weight' : 'Position'}</span>
            <span>{isLine ? '' : 'Weight'}</span>
            <span />
          </div>
          <div className="ps__row">
            {!isLine && (
              <button
                className="select"
                type="button"
                aria-label={`Stroke position: ${position}`}
                aria-haspopup="menu"
                aria-expanded="false"
                onClick={(event) =>
                  toggleMenu(
                    event.currentTarget,
                    STROKE_POSITIONS.map(([align, label]) => ({
                      label,
                      checked: stroke.align === align,
                      run: () => set({ align }),
                    })),
                  )
                }
              >
                <span>{position}</span>
                <Icon name="chevron-down" />
              </button>
            )}
            <NumberField
              label="Stroke weight"
              lead={<Icon name="menu" />}
              min={0}
              value={stroke.weight}
              onCommit={(weight) => set({ weight })}
              {...scrubbing(controller)}
            />
            <span />
            {isLine && <span />}
          </div>
        </>
      )}
    </section>
  );
}
