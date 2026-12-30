import { useEffect, useId } from 'react';
import { Icon } from '../../ui/Icon.js';
import { useSignal } from '../../ui/use-signal.js';
import { copyWords, NO_WORDS, type LayerTexts } from './layer-texts.js';
import type { PsdViewer } from './viewer.js';
import '../psd-design/psd-design.css';

/** What the selected text layer says, so that a part of it can be marked and copied as well. */
export function WordsSection({ viewer, texts }: { viewer: PsdViewer; texts: LayerTexts }) {
  const { ids } = useSignal(viewer.selection);
  const words = useSignal(texts.words);
  const failure = useSignal(texts.failure);
  const id = useId();
  const [only] = ids;
  const isText = ids.size === 1 && viewer.node(only!)?.kind === 'text';
  const load = () => void texts.load().catch(() => undefined);
  useEffect(() => {
    if (isText) load();
  }, [isText, only, texts]);
  if (!isText) return null;
  const text = words?.[only!] ?? '';
  const isReadable = text.trim() !== '';
  return (
    <section className="ps" aria-label="Text">
      <div className="ps__head">
        <span className="ps__title">Text</span>
        {isReadable && (
          <button
            className="icon-btn"
            type="button"
            aria-label="Copy text"
            data-tip="Copy text"
            onClick={() => copyWords(viewer, texts)}
          >
            <Icon name="copy" />
          </button>
        )}
      </div>
      <div className="words" aria-busy={!words && !failure}>
        {isReadable && (
          <>
            <label className="sr-only" htmlFor={id}>
              Words
            </label>
            <textarea
              key={only}
              id={id}
              className="input words__field"
              rows={Math.min(8, Math.max(2, text.split('\n').length))}
              readOnly
              spellCheck={false}
              value={text}
            />
          </>
        )}
        {words && !isReadable && <p className="words__note">{NO_WORDS}</p>}
        {!words && !failure && (
          <p className="words__note" role="status">
            <span className="spinner" aria-hidden="true" /> Reading the words…
          </p>
        )}
        {!words && failure && (
          <>
            <p className="words__note is-problem" role="alert">
              {failure}
            </p>
            <button className="btn btn--secondary btn--md" type="button" onClick={load}>
              Try again
            </button>
          </>
        )}
      </div>
    </section>
  );
}
