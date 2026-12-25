import { useState } from 'react';
import type { EditorSession } from '../../editor/session.js';
import { useSignal } from '../../ui/use-signal.js';
import { localComponents } from './component-list.js';
import { ComponentGrid, ComponentSearch } from './ComponentGrid.js';
import { placeComponent, startComponentDrag } from './place-component.js';
import './components.css';

/** The components of the open file, to be put on the canvas. */
export function ComponentAssets({ session }: { session: EditorSession }) {
  const [query, setQuery] = useState('');
  useSignal(session.controller.revision);
  const components = localComponents(session.controller.scene, query);
  const isEmpty = components.length === 0;
  return (
    <section className="component-assets" aria-label="Components in this file">
      <div className="sec-head">
        <span className="title">Components</span>
      </div>
      {isEmpty && !query ? (
        <p className="ps__hint">
          Select layers and choose “Create component” to use them in many places.
        </p>
      ) : (
        <ComponentSearch value={query} onChange={setQuery} />
      )}
      {isEmpty && query && <p className="ps__hint">No component has this in its name.</p>}
      {!isEmpty && (
        <ComponentGrid
          session={session}
          components={components}
          onPick={({ component }) => {
            placeComponent(session, component);
            session.focusCanvas();
          }}
          onDragStart={({ component }, event) => {
            startComponentDrag(event.dataTransfer, component);
            const picture = event.currentTarget.querySelector('img');
            if (picture)
              event.dataTransfer.setDragImage(picture, picture.width / 2, picture.height / 2);
          }}
        />
      )}
    </section>
  );
}
