import { isJsonSkeleton, type Effect, type PlacedEffect } from '@design-studio/effects';
import { useState } from 'react';
import { NO_LIBRARY_CHANGES } from '../../app/roles.js';
import { Icon } from '../../ui/Icon.js';
import { openMenuAt } from '../../ui/Menu.js';
import { RenameInput } from '../../ui/RenameInput.js';
import { useSignal } from '../../ui/use-signal.js';
import { counted, download } from '../psd-library/library.js';
import { effectMenu } from './effect-menu.js';
import type { EffectsApi } from './effects-api.js';
import { EffectSettings } from './EffectSettings.js';
import { EFFECT_ICONS, LOST_LAYER } from './EffectTreeRow.js';
import type { PageEffects } from './page-effects.js';
import './effects.css';

/** The effects on the file from front to back, and how the selected one looks and plays. */
export function EffectsPanel({
  page,
  mayEdit,
  exportUrl,
  onAdd,
}: {
  page: PageEffects;
  mayEdit: boolean;
  exportUrl: EffectsApi['exportUrl'];
  onAdd: () => void;
}) {
  const { store, stage } = page;
  const effects = useSignal(store.effects);
  const failure = useSignal(store.failure);
  const placed = useSignal(stage.placed);
  const selectedId = useSignal(store.selectedId);
  const selected = effects?.find(({ id }) => id === selectedId);
  const isLost = placed.some((one) => one.effect.id === selectedId && one.isLost);
  const count = effects?.length ?? 0;
  const asJson = (selected ? [selected] : (effects ?? [])).filter(({ files }) =>
    files.some(isJsonSkeleton),
  );
  return (
    <div className="rp__body">
      <section className="ps" aria-label="Effects">
        <div className="ps__head">
          <span className="ps__title">{count > 0 ? counted(count, 'effect') : 'Effects'}</span>
          {mayEdit && (
            <button
              className="icon-btn"
              type="button"
              aria-label="Add effects"
              data-tip="Add effects"
              onClick={onAdd}
            >
              <Icon name="plus" />
            </button>
          )}
        </div>
        {failure && !effects && (
          <p className="ps__hint" role="alert">
            {failure}{' '}
            <button className="btn btn--ghost" type="button" onClick={() => store.load()}>
              Try again
            </button>
          </p>
        )}
        {!failure && !effects && <p className="ps__hint">Loading effects…</p>}
        {effects && count === 0 && (
          <p className="ps__hint">
            {mayEdit
              ? 'Drop an animated WebP, GIF or PNG, a sequence of PNG files or a Spine export on the picture. Everybody sees it play in its place.'
              : `Nobody has put an effect on this file yet. ${NO_LIBRARY_CHANGES}`}
          </p>
        )}
        {count > 0 && (
          <div className="effects" role="listbox" aria-label="Effects">
            {[...placed].reverse().map((one) => (
              <Row
                key={one.effect.id}
                {...one}
                page={page}
                mayEdit={mayEdit}
                isSelected={one.effect.id === selectedId}
                exportUrl={exportUrl(one.effect.id)}
              />
            ))}
          </div>
        )}
        {count > 0 && (
          <button
            className="btn btn--secondary panel-btn"
            type="button"
            data-tip="The original files, with a text that says where they belong"
            onClick={() => download(exportUrl(selected?.id))}
          >
            Export {selected ? selected.name : 'all effects'}
          </button>
        )}
        {asJson.length > 0 && (
          <p className="ps__hint">
            Spine only gave JSON for {asJson.map(({ name }) => `“${name}”`).join(', ')}, so the
            export has .json there and not .skel. For .skel, export it from Spine as binary and add
            it again.
          </p>
        )}
      </section>
      {selected && (
        <EffectSettings
          key={selected.id}
          page={page}
          effect={selected}
          isLost={isLost}
          mayEdit={mayEdit}
        />
      )}
    </div>
  );
}

function Row({
  page,
  effect,
  isLost,
  isSelected,
  mayEdit,
  exportUrl,
}: PlacedEffect<Effect> & {
  page: PageEffects;
  isSelected: boolean;
  mayEdit: boolean;
  exportUrl: string;
}) {
  const [isRenaming, setRenaming] = useState(false);
  const states = useSignal(page.stage.states);
  const { id, name, kind, look } = effect;
  const hasFailed = states.get(id) === 'failed' && !look.isHidden;
  const isLoading = !states.has(id) && !look.isHidden;
  const rename = mayEdit ? () => setRenaming(true) : undefined;
  const menu = () => effectMenu(page, effect, { exportUrl, rename });
  return (
    <div
      className={`effect${isSelected ? ' is-selected' : ''}${look.isHidden ? ' is-hidden' : ''}`}
      role="option"
      aria-selected={isSelected}
      aria-label={name}
      data-state={hasFailed ? 'failed' : isLoading ? 'loading' : 'ready'}
      tabIndex={0}
      onClick={() => {
        page.select(id);
        page.viewer.focus();
      }}
      onDoubleClick={rename}
      onContextMenu={(event) => {
        event.preventDefault();
        page.select(id);
        openMenuAt(event.clientX, event.clientY, menu());
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || event.key !== 'Enter') return;
        event.preventDefault();
        page.select(id);
      }}
    >
      <Icon name={EFFECT_ICONS[kind]} className="effect__kind" />
      {isRenaming ? (
        <RenameInput
          value={name}
          label="Name of the effect"
          className="effect__rename"
          onDone={(next) => {
            setRenaming(false);
            if (next) page.store.change(id, { name: next });
          }}
        />
      ) : (
        <span className="effect__name">{name}</span>
      )}
      {isLoading && <span className="spinner" role="img" aria-label="Loading" />}
      {(isLost || hasFailed) && (
        <span
          className="layer__warning"
          role="img"
          aria-label={hasFailed ? 'This effect could not be loaded' : LOST_LAYER}
          data-tip={hasFailed ? 'This effect could not be loaded' : LOST_LAYER}
        >
          <Icon name="triangle-alert" />
        </span>
      )}
      {mayEdit && (
        <button
          className="icon-btn effect__eye"
          type="button"
          aria-label={`${look.isHidden ? 'Show' : 'Hide'} ${name}`}
          data-tip={look.isHidden ? 'Show' : 'Hide'}
          onClick={(event) => {
            event.stopPropagation();
            page.toggleHidden(effect);
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Icon name={look.isHidden ? 'eye-off' : 'eye'} />
        </button>
      )}
      <button
        className="icon-btn"
        type="button"
        aria-label={`More actions for ${name}`}
        aria-haspopup="menu"
        onClick={(event) => {
          event.stopPropagation();
          page.select(id);
          const box = event.currentTarget.getBoundingClientRect();
          openMenuAt(box.left, box.bottom + 4, menu());
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <Icon name="ellipsis" />
      </button>
    </div>
  );
}
