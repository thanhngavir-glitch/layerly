import { LOOK_LIMITS, type Effect, type EffectLook } from '@design-studio/effects';
import { useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../ui/Icon.js';
import { toggleMenu, type MenuItem } from '../../ui/Menu.js';
import { NumberField } from '../../ui/NumberField.js';
import { useSignal } from '../../ui/use-signal.js';
import { tidyDegrees } from './geometry.js';
import { LayerPicker } from './LayerPicker.js';
import type { PageEffects } from './page-effects.js';

type NumberKey = 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'speed' | 'delay' | 'fps';

/** Everything that can be changed about one effect. */
export function EffectSettings({
  page,
  effect,
  isLost,
  mayEdit,
}: {
  page: PageEffects;
  effect: Effect;
  isLost: boolean;
  mayEdit: boolean;
}) {
  const { look, kind, facts } = effect;
  const { place, scale, speed, fps, delay } = LOOK_LIMITS;
  const [picking, setPicking] = useState<'above' | 'below'>();
  useSignal(page.stage.states);
  /** What a drag on a label has reached. It becomes one step at the end. */
  const scrubbed = useRef<{ value?: Partial<EffectLook> }>(undefined);
  const number = (
    key: NumberKey,
    label: string,
    lead: ReactNode,
    more: {
      min?: number;
      max?: number;
      factor?: number;
      suffix?: string;
      step?: number;
      tidy?: (value: number) => number;
    },
  ) => {
    const { factor = 1, min = -Infinity, max = Infinity, tidy, ...rest } = more;
    return (
      <NumberField
        label={label}
        lead={lead}
        value={look[key] * factor}
        min={min * factor}
        max={max * factor}
        disabled={!mayEdit}
        onCommit={(value) => {
          const next = { [key]: tidy ? tidy(value) : value / factor };
          if (scrubbed.current) {
            scrubbed.current.value = next;
            page.store.showDraft(effect.id, next);
          } else page.change(effect, next, key);
        }}
        onScrubStart={() => (scrubbed.current = {})}
        onScrubEnd={() => {
          const { value } = scrubbed.current ?? {};
          scrubbed.current = undefined;
          if (value) page.change(effect, value);
        }}
        {...rest}
      />
    );
  };
  const choice = (label: string, value: string, items: () => MenuItem[]) => (
    <button
      className="select"
      type="button"
      disabled={!mayEdit}
      aria-haspopup="menu"
      aria-expanded="false"
      aria-label={`${label}: ${value}`}
      onClick={(event) => toggleMenu(event.currentTarget, items())}
    >
      <span>{value}</span>
      <Icon name="chevron-down" />
    </button>
  );
  const check = (key: 'isLoop' | 'isPremultiplied', label: string) => (
    <label className="check">
      <input
        type="checkbox"
        checked={look[key]}
        disabled={!mayEdit}
        onChange={(event) => page.change(effect, { [key]: event.target.checked })}
      />
      {label}
    </label>
  );
  const { anchor } = look;
  const placeText = anchor
    ? `${anchor.side === 'above' ? 'Above' : 'Below'} ${anchor.path.at(-1)}`
    : 'On top of everything';
  const { width, height } = page.stage.boxOf(effect);
  const choices = page.stage.choicesOf(effect.id);
  /** Names from the file. What is not chosen keeps its first look. */
  const named = (key: 'animation' | 'skin', label: string, names: readonly string[]) =>
    choice(label, look[key] ?? 'None', () =>
      names.map((name) => ({
        ...{ label: name, checked: look[key] === name },
        run: () => page.change(effect, { [key]: name }),
      })),
    );
  return (
    <>
      <section className="ps" aria-label="Place">
        <div className="ps__head">
          <span className="ps__title">Place</span>
        </div>
        <div className="ps__row ps__row--2">
          {number('x', 'X position', 'X', { min: -place, max: place })}
          {number('y', 'Y position', 'Y', { min: -place, max: place })}
        </div>
        <div className="ps__row ps__row--2">
          {number('scale', 'Scale', <Icon name="scaling" />, {
            ...{ ...scale, factor: 100, suffix: '%' },
          })}
          {number('rotation', 'Rotation', <Icon name="rotate-cw" />, {
            ...{ suffix: '°', tidy: tidyDegrees },
          })}
        </div>
        <div className="ps__row ps__row--1">
          {choice('Lies', placeText, () => [
            {
              ...{ label: 'On top of everything', checked: !anchor },
              run: () => page.tieTo(effect),
            },
            { label: 'Above a layer…', run: () => setPicking('above') },
            { label: 'Below a layer…', run: () => setPicking('below') },
          ])}
        </div>
        {isLost && (
          <p className="ps__hint" role="status">
            The layer “{anchor?.path.at(-1)}” is not in this version of the file, so the effect lies
            on top of everything. Choose another place, or leave it until the layer is back.
          </p>
        )}
      </section>
      <section className="ps" aria-label="Look">
        <div className="ps__head">
          <span className="ps__title">Look</span>
        </div>
        <div className="ps__row ps__row--2">
          {number('opacity', 'Opacity', <Icon name="blend" />, {
            ...{ min: 0, max: 1, factor: 100, suffix: '%' },
          })}
          {choice('Blending', look.blend === 'additive' ? 'Additive' : 'Normal', () =>
            (['normal', 'additive'] as const).map((blend) => ({
              label: blend === 'additive' ? 'Additive' : 'Normal',
              detail: blend === 'additive' ? 'Adds its light to what is below' : undefined,
              checked: look.blend === blend,
              run: () => page.change(effect, { blend }),
            })),
          )}
        </div>
      </section>
      <section className="ps" aria-label="Playing">
        <div className="ps__head">
          <span className="ps__title">Playing</span>
        </div>
        <div className="ps__row ps__row--2">
          {number('speed', 'Speed', <Icon name="play" />, { ...speed, suffix: 'x', step: 0.1 })}
          {number('delay', 'Start delay in seconds', <Icon name="clock" />, {
            ...{ min: 0, max: delay, suffix: ' s', step: 0.1 },
          })}
        </div>
        {kind === 'sequence' && (
          <div className="ps__row ps__row--2">
            {number('fps', 'Frames per second', <Icon name="film" />, { ...fps, suffix: ' fps' })}
          </div>
        )}
        <div className="effect-checks">{check('isLoop', 'Play again and again')}</div>
      </section>
      {kind === 'spine' && (
        <section className="ps" aria-label="Spine">
          <div className="ps__head">
            <span className="ps__title">Spine</span>
          </div>
          <div className="ps__row ps__row--1">
            {named('animation', 'Animation', choices?.animations ?? [])}
          </div>
          <div className="ps__row ps__row--1">{named('skin', 'Skin', choices?.skins ?? [])}</div>
          <div
            className="effect-checks"
            data-tip="Change it when edges look too dark or too bright"
          >
            {check('isPremultiplied', 'Premultiplied colors')}
          </div>
        </section>
      )}
      <section className="ps" aria-label="Facts">
        <dl className="facts viewer-facts">
          <div>
            <dt>Original size</dt>
            <dd>{`${Math.round(width)} × ${Math.round(height)}`}</dd>
          </div>
          {facts.frames !== undefined && (
            <div>
              <dt>Frames</dt>
              <dd>{facts.frames}</dd>
            </div>
          )}
          {facts.spine && (
            <div>
              <dt>Spine version</dt>
              <dd>{facts.spine}</dd>
            </div>
          )}
        </dl>
      </section>
      {picking && (
        <LayerPicker
          nodes={page.viewer.manifest.children}
          title={picking === 'above' ? 'Lay above' : 'Lay below'}
          onClose={() => setPicking(undefined)}
          onPick={(id) => {
            page.tieTo(effect, id, picking);
            setPicking(undefined);
          }}
        />
      )}
    </>
  );
}
