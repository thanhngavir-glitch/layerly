import type { NodeProperties, TextRunStyle } from '@design-studio/document';
import type { EditorController } from '@design-studio/editor-engine';
import { textBlock, type SceneNode } from '@design-studio/scene';
import { Icon, type IconName } from '../ui/Icon.js';
import { toggleMenu } from '../ui/Menu.js';
import { NumberField } from '../ui/NumberField.js';
import { FONT_FAMILIES, weightName, weightsOf } from './fonts.js';

type TextStyle = NodeProperties['textStyle'];
type Range = { start: number; end: number };
type SectionProps = { controller: EditorController; nodes: SceneNode[] };

const SIZES = [10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 64, 96];
const RESIZING: [NodeProperties['textAutoResize'], string, IconName][] = [
  ['WIDTH_AND_HEIGHT', 'Auto width', 'move-horizontal'],
  ['HEIGHT', 'Auto height', 'move-vertical'],
  ['NONE', 'Fixed size', 'square'],
];
const ALIGNMENTS: [TextStyle['textAlign'], string, IconName][] = [
  ['LEFT', 'Text align left', 'text-align-start'],
  ['CENTER', 'Text align center', 'text-align-center'],
  ['RIGHT', 'Text align right', 'text-align-end'],
  ['JUSTIFIED', 'Text justify', 'text-align-justify'],
];
const VERTICAL: [TextStyle['verticalAlign'], string, IconName][] = [
  ['TOP', 'Text align top', 'arrow-up-to-line'],
  ['CENTER', 'Text align middle', 'fold-vertical'],
  ['BOTTOM', 'Text align bottom', 'arrow-down-to-line'],
];

/** The characters that are selected while typing. Without any, the whole text is meant. */
export function editedRange(controller: EditorController): Range | undefined {
  const range = controller.textEditing?.range;
  return range && range.end > range.start ? range : undefined;
}

/** The value of a style that all the texts, or the selected characters, have in common. */
export function commonStyle<K extends keyof TextRunStyle>(
  nodes: readonly SceneNode[],
  key: K,
  range?: Range,
): TextRunStyle[K] | undefined {
  const values = new Map<string, unknown>();
  for (const { properties } of nodes) {
    const { characters, styledRanges, textStyle, fills } = properties;
    const { start, end } = range ?? { start: 0, end: characters.length };
    const whole = key === 'fills' ? fills : textStyle[key as keyof TextStyle];
    const add = (value: unknown) => values.set(JSON.stringify(value), value);
    let covered = start;
    for (const part of styledRanges) {
      if (part.end <= start || part.start >= end) continue;
      if (part.start > covered) add(whole);
      add(part.style[key] ?? whole);
      covered = part.end;
    }
    if (covered < end || start === end) add(whole);
  }
  const [value, ...more] = [...values.values()];
  return more.length === 0 ? (value as TextRunStyle[K]) : undefined;
}

export function styleTexts({ controller, nodes }: SectionProps, style: TextRunStyle): void {
  controller.textEditing?.settle();
  controller.commands.styleText(
    nodes.map(({ id }) => id),
    style,
    editedRange(controller),
  );
  // After using a menu, typing goes on. A number field keeps the focus until it is left.
  if (!(document.activeElement instanceof HTMLInputElement)) controller.textEditing?.focus?.();
}

export function TextResizing({ controller, nodes }: SectionProps) {
  const modes = new Set(nodes.map(({ properties }) => properties.textAutoResize));
  const ids = nodes.map(({ id }) => id);
  return (
    <>
      <div className="ps__label">Resizing</div>
      <div className="ps__row ps__row--full">
        <div className="seg seg--fill" role="group" aria-label="Text resizing">
          {RESIZING.map(([mode, label, icon]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={modes.size === 1 && modes.has(mode)}
              aria-label={label}
              data-tip={label}
              onClick={() => controller.commands.edit(ids, () => ({ textAutoResize: mode }))}
            >
              <Icon name={icon} />
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

export function TypographySection({ controller, nodes }: SectionProps) {
  const { commands, textShaper } = controller;
  const range = editedRange(controller);
  const ids = nodes.map(({ id }) => id);
  const read = <K extends keyof TextRunStyle>(key: K) => commonStyle(nodes, key, range);
  const change = (style: TextRunStyle) => styleTexts({ controller, nodes }, style);
  const layout = <K extends keyof TextStyle>(key: K): TextStyle[K] | undefined => {
    const values = new Set(nodes.map(({ properties }) => properties.textStyle[key]));
    return values.size === 1 ? [...values][0] : undefined;
  };
  const family = read('fontFamily');
  const weight = read('fontWeight');
  const size = read('fontSize');
  const missing = [
    ...new Set(nodes.flatMap((node) => textShaper?.missingFonts(textBlock(node.properties)) ?? [])),
  ];
  const scrubbing = {
    onScrubStart: () => {
      controller.textEditing?.settle();
      commands.beginGesture();
    },
    onScrubEnd: () => commands.endGesture(),
  };
  /** Shows the font once it is here, so the text does not flash in another one. */
  const useFont = async (fontFamily: string, fontWeight: number) => {
    const block = textBlock(nodes[0]!.properties);
    const look = { ...block.runs[0]!.look, fontFamily, fontWeight };
    await textShaper?.prepare({ ...block, runs: [{ length: block.text.length, look }] });
    change({ fontFamily, fontWeight });
  };
  const nearest = (weights: number[]) =>
    weights.reduce((best, each) =>
      Math.abs(each - (weight ?? 400)) < Math.abs(best - (weight ?? 400)) ? each : best,
    );
  const percent = (value: number | undefined) => value && Math.round(value * 10_000) / 100;
  return (
    <section className="ps" aria-label="Typography">
      <div className="ps__head">
        <span className="ps__title">Typography</span>
      </div>
      <div className="ps__row ps__row--full">
        <button
          className="select"
          type="button"
          aria-label={`Font: ${family ?? 'Mixed'}`}
          aria-haspopup="menu"
          aria-expanded="false"
          onClick={(event) =>
            toggleMenu(
              event.currentTarget,
              FONT_FAMILIES.map((each) => ({
                label: each,
                checked: each === family,
                run: () => void useFont(each, nearest(weightsOf(each))),
              })),
            )
          }
        >
          <span>{family ?? 'Mixed'}</span>
          <Icon name="chevron-down" />
        </button>
      </div>
      {missing.length > 0 && (
        <p className="ps__hint ps__hint--warning" role="alert">
          {missing.join(', ')} is not available, so Inter is shown instead.
        </p>
      )}
      <div className="ps__row">
        <button
          className="select"
          type="button"
          aria-label={`Font weight: ${weight ? weightName(weight) : 'Mixed'}`}
          aria-haspopup="menu"
          aria-expanded="false"
          onClick={(event) =>
            toggleMenu(
              event.currentTarget,
              weightsOf(family ?? 'Inter').map((each) => ({
                label: weightName(each),
                checked: each === weight,
                run: () =>
                  family ? void useFont(family, each) : change({ fontWeight: each }),
              })),
            )
          }
        >
          <span>{weight ? weightName(weight) : 'Mixed'}</span>
          <Icon name="chevron-down" />
        </button>
        <div className="font-size">
          <NumberField
            label="Font size"
            min={1}
            max={2000}
            value={size}
            onCommit={(fontSize) => change({ fontSize })}
          />
          <button
            className="icon-btn"
            type="button"
            aria-label="Font size presets"
            aria-haspopup="menu"
            aria-expanded="false"
            onClick={(event) =>
              toggleMenu(
                event.currentTarget,
                SIZES.map((each) => ({
                  label: String(each),
                  checked: each === size,
                  run: () => change({ fontSize: each }),
                })),
              )
            }
          >
            <Icon name="chevron-down" className="i--sm" />
          </button>
        </div>
        <span />
      </div>
      <div className="ps__row ps__row--labels">
        <span>Line height</span>
        <span>Letter spacing</span>
        <span />
      </div>
      <div className="ps__row">
        <NumberField
          label="Line height"
          lead={<Icon name="move-vertical" />}
          suffix="%"
          min={1}
          max={1000}
          value={percent(read('lineHeight'))}
          onCommit={(value) => change({ lineHeight: value / 100 })}
          {...scrubbing}
        />
        <NumberField
          label="Letter spacing"
          lead={<Icon name="move-horizontal" />}
          suffix="%"
          min={-100}
          max={1000}
          value={read('letterSpacing')}
          onCommit={(letterSpacing) => change({ letterSpacing })}
          {...scrubbing}
        />
        <span />
      </div>
      <div className="ps__label">Alignment</div>
      <div className="ps__row ps__row--align">
        <div className="seg" role="group" aria-label="Horizontal text alignment">
          {ALIGNMENTS.map(([textAlign, label, icon]) => (
            <button
              key={textAlign}
              type="button"
              aria-pressed={layout('textAlign') === textAlign}
              aria-label={label}
              data-tip={label}
              onClick={() => commands.setTextLayout(ids, { textAlign })}
            >
              <Icon name={icon} />
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Vertical text alignment">
          {VERTICAL.map(([verticalAlign, label, icon]) => (
            <button
              key={verticalAlign}
              type="button"
              aria-pressed={layout('verticalAlign') === verticalAlign}
              aria-label={label}
              data-tip={label}
              onClick={() => commands.setTextLayout(ids, { verticalAlign })}
            >
              <Icon name={icon} />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
