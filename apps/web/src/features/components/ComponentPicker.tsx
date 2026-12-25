import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { EditorSession } from '../../editor/session.js';
import { Icon } from '../../ui/Icon.js';
import { place } from '../../ui/placement.js';
import { useSignal } from '../../ui/use-signal.js';
import { localComponents, type LocalComponent } from './component-list.js';
import { ComponentGrid, ComponentSearch } from './ComponentGrid.js';

type ComponentPickerProps = {
  session: EditorSession;
  title: string;
  anchor: HTMLElement;
  isCurrent: (component: LocalComponent) => boolean;
  problemOf?: (component: LocalComponent) => string | undefined;
  onPick: (component: LocalComponent) => void;
  onClose: () => void;
};

/** Chooses one of the components of the file. */
export function ComponentPicker(props: ComponentPickerProps) {
  const { session, title, anchor, onPick, onClose } = props;
  const element = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  useSignal(session.controller.revision);
  const components = localComponents(session.controller.scene, query);

  useLayoutEffect(() => place(element.current!, anchor.getBoundingClientRect(), 'left-start', 12), []);
  useEffect(() => {
    const onPointerDown = ({ target }: PointerEvent) => {
      const isInside = element.current!.contains(target as Node) || anchor.contains(target as Node);
      if (!isInside) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
      anchor.focus();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);

  return createPortal(
    <div
      ref={element}
      className="popover component-picker"
      role="dialog"
      aria-label={title}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="sec-head">
        <span className="title">{title}</span>
        <button className="icon-btn" type="button" aria-label="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <ComponentSearch value={query} onChange={setQuery} autoFocus />
      <div className="component-picker__list">
        {components.length === 0 && <p className="ps__hint">No component has this in its name.</p>}
        <ComponentGrid
          session={session}
          components={components}
          isCurrent={props.isCurrent}
          problemOf={props.problemOf}
          onPick={(component) => {
            onPick(component);
            onClose();
          }}
        />
      </div>
    </div>,
    document.body,
  );
}
