import type { DragEvent } from 'react';
import type { EditorSession } from '../../editor/session.js';
import { Icon } from '../../ui/Icon.js';
import type { LocalComponent } from './component-list.js';
import { ComponentPicture } from './ComponentPicture.js';

export function ComponentSearch({
  value,
  onChange,
  autoFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <label className="field field--text component-search">
      <span className="field__label">
        <Icon name="search" />
      </span>
      <input
        type="search"
        aria-label="Search components"
        placeholder="Search components"
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

type ComponentGridProps = {
  session: EditorSession;
  components: readonly LocalComponent[];
  onPick: (component: LocalComponent) => void;
  onDragStart?: (component: LocalComponent, event: DragEvent) => void;
  isCurrent?: (component: LocalComponent) => boolean;
  /** Why a component cannot be picked. */
  problemOf?: (component: LocalComponent) => string | undefined;
};

export function ComponentGrid(props: ComponentGridProps) {
  const { session, components, onPick, onDragStart, isCurrent, problemOf } = props;
  return (
    <ul className="asset-grid" aria-label="Components">
      {components.map((each) => {
        const problem = problemOf?.(each);
        return (
          <li key={each.id}>
            <button
              className="asset"
              type="button"
              aria-label={each.name}
              aria-current={isCurrent?.(each) || undefined}
              aria-disabled={problem ? true : undefined}
              data-tip={problem ?? each.name}
              draggable={Boolean(onDragStart)}
              onDragStart={(event) => onDragStart?.(each, event)}
              onClick={() => !problem && onPick(each)}
            >
              <ComponentPicture session={session} component={each.component} />
              <span className="asset__name">{each.name}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
