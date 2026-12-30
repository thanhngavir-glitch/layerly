import { formatKeys } from '@design-studio/editor-engine';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { iconOf } from '../../editor/LayersSection.js';
import type { EditorSession } from '../../editor/session.js';
import { Icon, type IconName } from '../../ui/Icon.js';
import { useSignal } from '../../ui/use-signal.js';
import { useVisibleRows } from '../../ui/use-visible-rows.js';
import type { Hit, PageHits } from './design-index.js';
import { hitsOf } from './design-search.js';
import { excerptOf } from './excerpt.js';
import './design-search.css';

const ROW_HEIGHT = 40;
const LABEL = 'Find text and layers';
const optionId = (id: string) => `find-${id}`;

/** The search for texts and layers on all pages, above the pages and the layer list. */
export function DesignSearch({ session }: { session: EditorSession }) {
  const { isOpen } = useSignal(session.search.state);
  return (
    <section className="find" aria-label="Find in this design">
      {isOpen ? (
        <OpenSearch session={session} />
      ) : (
        <button className="find__open" type="button" onClick={() => session.search.open()}>
          <Icon name="search" />
          <span>{LABEL}</span>
          <span className="find__keys">{formatKeys('⌘F', session.mac)}</span>
        </button>
      )}
    </section>
  );
}

function OpenSearch({ session }: { session: EditorSession }) {
  const { search } = session;
  const { query, pages, active } = useSignal(search.state);
  const calls = useSignal(search.calls);
  const field = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => hitsOf(pages), [pages]);
  const at = hits.findIndex(({ id }) => id === active);
  const isAsking = query.trim() !== '';

  // After the panel is shown again, because what is hidden cannot take the focus.
  useEffect(() => {
    field.current!.focus({ preventScroll: true });
    field.current!.select();
  }, [calls]);

  const close = () => {
    search.close();
    session.focusCanvas();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // These keys belong to the input method while it puts a letter together.
    if (event.nativeEvent.isComposing) return;
    const handled: Record<string, () => void> = {
      ArrowDown: () => search.move(1),
      ArrowUp: () => search.move(-1),
      Enter: () => search.step(event.shiftKey ? -1 : 1),
      Escape: close,
    };
    if (!handled[event.key]) return;
    event.preventDefault();
    event.stopPropagation();
    handled[event.key]!();
  };
  return (
    <>
      <div className="find__head">
        <label className="field field--text find__field">
          <span className="field__label">
            <Icon name="search" />
          </span>
          <input
            ref={field}
            aria-label={LABEL}
            placeholder={LABEL}
            role="combobox"
            aria-expanded={hits.length > 0}
            aria-controls="find-list"
            aria-autocomplete="list"
            aria-activedescendant={at >= 0 ? optionId(active!) : undefined}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => search.setQuery(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <span className="find__count" role="status" aria-label="Results">
            {isAsking && pages && (hits.length > 0 ? `${at + 1} of ${hits.length}` : 'None')}
          </span>
        </label>
        <button
          className="icon-btn"
          type="button"
          aria-label="Close search"
          data-tip="Close search"
          data-keys="Esc"
          onClick={close}
        >
          <Icon name="x" />
        </button>
      </div>
      {isAsking && !pages && <p className="ps__hint">Reading the design…</p>}
      {isAsking && pages && hits.length === 0 && (
        <p className="ps__hint">
          No text or layer here has “{query.trim()}” in it. Try fewer letters; marks and capitals do
          not matter.
        </p>
      )}
      {pages && hits.length > 0 && (
        <Results session={session} pages={pages} query={query} active={active} />
      )}
    </>
  );
}

type ResultRow = { page: PageHits; hit?: Hit; position: number };

function Results({
  session,
  pages,
  query,
  active,
}: {
  session: EditorSession;
  pages: PageHits[];
  query: string;
  active?: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const { view, update } = useVisibleRows(scroller, ROW_HEIGHT);
  const rows = useMemo(() => {
    let position = 0;
    return pages.flatMap((page): ResultRow[] => [
      { page, position },
      ...page.hits.map((hit) => ({ page, hit, position: (position += 1) })),
    ]);
  }, [pages]);
  const count = rows.length - pages.length;
  const at = rows.findIndex(({ hit }) => hit !== undefined && hit.id === active);

  useLayoutEffect(() => {
    const element = scroller.current!;
    // The name of the page is shown together with its first result.
    const top = (at > 0 && !rows[at - 1]!.hit ? at - 1 : at) * ROW_HEIGHT;
    const bottom = (at + 1) * ROW_HEIGHT;
    if (at < 0) return;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (bottom > element.scrollTop + element.clientHeight)
      element.scrollTop = bottom - element.clientHeight;
    update();
  }, [active, query]);

  return (
    <div ref={scroller} className="find__scroll" onScroll={update}>
      <div
        className="find__list"
        id="find-list"
        role="listbox"
        aria-label="Results"
        style={{ height: rows.length * ROW_HEIGHT }}
        // The field keeps the focus, so that Enter goes on from the result that was clicked.
        onMouseDown={(event) => event.preventDefault()}
      >
        {rows.slice(view.first, view.first + view.count).map(({ page, hit, position }, index) => {
          const style = { top: (view.first + index) * ROW_HEIGHT };
          return hit ? (
            <Result
              key={hit.id}
              session={session}
              hit={hit}
              page={page.name}
              query={query}
              isActive={hit.id === active}
              position={position}
              count={count}
              style={style}
            />
          ) : (
            <div key={page.id} className="find__page" role="presentation" style={style}>
              <span>{page.name}</span>
              <span className="find__page-count">{page.hits.length}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Result({
  session,
  hit,
  page,
  query,
  isActive,
  position,
  count,
  style,
}: {
  session: EditorSession;
  hit: Hit;
  page: string;
  query: string;
  isActive: boolean;
  position: number;
  count: number;
  style: CSSProperties;
}) {
  const { icon, kind } = kindOf(session, hit);
  const { id, name, text, within, isHidden, isLocked } = hit;
  return (
    <div
      className={`find__hit${isActive ? ' is-active' : ''}${isHidden ? ' is-hidden' : ''}`}
      id={optionId(id)}
      role="option"
      aria-selected={isActive}
      aria-setsize={count}
      aria-posinset={position}
      data-type={hit.type.toLowerCase().replace('_', '-')}
      style={style}
      onClick={() => session.search.goTo(id)}
    >
      <span className="find__icon" role="img" aria-label={kind} data-tip={kind}>
        <Icon name={icon} />
      </span>
      <span className="find__words">
        <span className="find__name">
          <Marked text={name} query={query} />
          {within && <small> in {within.name}</small>}
        </span>
        <span className="find__text">{text ? <Marked text={text} query={query} /> : kind}</span>
        <span className="sr-only">on {page}</span>
      </span>
      {isHidden && (
        <span className="find__state" role="img" aria-label="Hidden" data-tip="Hidden">
          <Icon name="eye-off" />
        </span>
      )}
      {isLocked && (
        <span className="find__state" role="img" aria-label="Locked" data-tip="Locked">
          <Icon name="lock" />
        </span>
      )}
    </div>
  );
}

function Marked({ text, query }: { text: string; query: string }) {
  const excerpt = excerptOf(text, query);
  // No more than a row can show, because a text can be as long as a book.
  if (!excerpt) return text.slice(0, 120);
  const { before, hit, after } = excerpt;
  return (
    <>
      {before}
      <mark>{hit}</mark>
      {after}
    </>
  );
}

function kindOf(session: EditorSession, { id, type, within }: Hit): { icon: IconName; kind: string } {
  // What is inside of an instance is only found for its words.
  const node = within ? undefined : session.controller.store.readNode(id);
  const icon = node ? iconOf(node, true) : 'type';
  const words = type.toLowerCase().replaceAll('_', ' ');
  const kinds: Partial<Record<IconName, string>> = {
    type: 'Text',
    image: 'Image',
    'move-up-right': 'Arrow',
  };
  return { icon, kind: kinds[icon] ?? words[0]!.toUpperCase() + words.slice(1) };
}
