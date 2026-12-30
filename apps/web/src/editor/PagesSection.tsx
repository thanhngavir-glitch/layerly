import { useState } from 'react';
import { copyName } from '../ui/copy-text.js';
import { Icon } from '../ui/Icon.js';
import { openMenuAt } from '../ui/Menu.js';
import { RenameInput } from '../ui/RenameInput.js';
import { useSignal } from '../ui/use-signal.js';
import type { EditorSession } from './session.js';

export function PagesSection({ session }: { session: EditorSession }) {
  const { controller } = session;
  const { commands } = controller;
  useSignal(controller.revision);
  const { renaming } = useSignal(session.layout);
  const [query, setQuery] = useState<string>();
  const pages = commands.pages();
  const text = query?.trim().toLowerCase() ?? '';
  const shown = pages.filter((page) => page.name.toLowerCase().includes(text));

  const rename = (id?: string) => session.changeLayout({ renaming: id });
  const add = () => {
    setQuery(undefined);
    controller.setPage(commands.addPage());
  };
  return (
    <section className="pages" aria-label="Pages">
      <div className="sec-head">
        <span className="title">Pages</span>
        <button
          className="icon-btn"
          type="button"
          aria-label="Search pages"
          aria-pressed={query !== undefined}
          data-tip="Search pages"
          onClick={() => setQuery(query === undefined ? '' : undefined)}
        >
          <Icon name="search" />
        </button>
        <button
          className="icon-btn"
          type="button"
          aria-label="Add new page"
          data-tip="Add new page"
          onClick={add}
        >
          <Icon name="plus" />
        </button>
      </div>
      {query !== undefined && (
        <label className="field field--text pages__search">
          <input
            type="search"
            placeholder="Search pages"
            aria-label="Search pages"
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Enter' && shown[0]) controller.setPage(shown[0].id);
              if (event.key === 'Escape') setQuery(undefined);
            }}
          />
        </label>
      )}
      <div role="listbox" aria-label="Pages">
        {shown.map((page) =>
          renaming === page.id ? (
            <div key={page.id} className="page-row" role="option" aria-selected="true">
              <RenameInput
                className="layer__rename"
                label="Page name"
                value={page.name}
                onDone={(name) => {
                  if (name) commands.renamePage(page.id, name);
                  rename();
                  session.focusCanvas();
                }}
              />
            </div>
          ) : (
            <button
              key={page.id}
              className="page-row"
              type="button"
              role="option"
              aria-selected={page.id === controller.pageId}
              aria-current={page.id === controller.pageId}
              onClick={() => controller.setPage(page.id)}
              onDoubleClick={() => rename(page.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                openMenuAt(event.clientX, event.clientY, [
                  { label: 'Rename', run: () => rename(page.id) },
                  { label: 'Copy name', run: () => copyName(page.name) },
                  {
                    label: 'Delete',
                    disabled: pages.length < 2,
                    run: () => void commands.deletePage(page.id),
                  },
                ]);
              }}
            >
              <span className="page-row__name">{page.name}</span>
            </button>
          ),
        )}
        {shown.length === 0 && <p className="ps__hint">No page has this name.</p>}
      </div>
    </section>
  );
}
