import { keepBreaks, showBreaks, wordsOf, type PsdText } from '@design-studio/psd-design';
import { useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import type { EditorSession } from '../../editor/session.js';
import { showToast } from '../../ui/Toast.js';
import { useSignal } from '../../ui/use-signal.js';
import './psd-design.css';

/** The texts of a layer of the PSD. The server draws them with the fonts and effects they have. */
export function WordsSection({ session, node }: { session: EditorSession; node: string }) {
  const { controller, psd } = session;
  useSignal(psd.state);
  const entry = psd.entryOf(node);
  if (!entry || entry.texts.length === 0) return null;
  const words = wordsOf(controller.store, entry, node);
  return (
    <section className="ps" aria-label="Text">
      <div className="ps__head">
        <span className="ps__title">Text</span>
      </div>
      {entry.texts.map((text, index) => (
        <WordsField
          key={text.key}
          session={session}
          node={node}
          text={text}
          isFirst={index === 0}
          isAlone={entry.texts.length === 1}
          value={words[text.key]!}
          onSave={(next) => psd.setWords(node, { ...words, [text.key]: next })}
        />
      ))}
    </section>
  );
}

function WordsField({
  session,
  node,
  text,
  isFirst,
  isAlone,
  value,
  onSave,
}: {
  session: EditorSession;
  node: string;
  text: PsdText;
  isFirst: boolean;
  isAlone: boolean;
  value: string;
  onSave: (words: string) => Promise<void>;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState<string>();
  const [isDrawing, setDrawing] = useState(false);
  /** Set at once: a key that is done with the words takes the focus away as well. */
  const isBusy = useRef(false);
  const [failure, setFailure] = useState<string>();
  const wanted = useSignal(session.psd.wanted);
  useEffect(() => {
    if (wanted !== node || !isFirst) return;
    session.psd.wanted.publish(undefined);
    field.current?.focus();
    field.current?.select();
  }, [wanted, node, isFirst, session]);

  const shown = showBreaks(value);
  const save = async () => {
    if (draft === undefined || isBusy.current) return;
    const next = keepBreaks(value, draft);
    if (next === value) return setDraft(undefined);
    if (!next.trim()) return setFailure('A text needs words. To remove it, delete the layer.');
    isBusy.current = true;
    setDrawing(true);
    try {
      await onSave(next);
      setDraft(undefined);
    } catch (error) {
      setFailure(errorMessage(error));
      if (!isShown.current) showToast(errorMessage(error));
    } finally {
      isBusy.current = false;
      setDrawing(false);
    }
  };
  /** Somebody who selects another layer right away wants to keep the words as well. */
  const latest = useRef(save);
  latest.current = save;
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
      void latest.current();
    };
  }, []);
  const isOff = text.reason !== undefined;
  const note = failure ?? text.reason;
  return (
    <div className="words" aria-busy={isDrawing}>
      <label className={isAlone ? 'sr-only' : 'words__name'} htmlFor={id}>
        {isAlone ? 'Words' : text.name}
      </label>
      <textarea
        ref={field}
        id={id}
        className="input words__field"
        rows={Math.min(8, Math.max(2, (draft ?? shown).split('\n').length))}
        maxLength={20_000}
        spellCheck={false}
        value={draft ?? shown}
        readOnly={isOff || isDrawing}
        aria-invalid={failure ? true : undefined}
        aria-describedby={note ? `${id}-note` : undefined}
        onChange={(event) => {
          setDraft(event.target.value);
          setFailure(undefined);
        }}
        onBlur={() => void save()}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const isDone = event.key === 'Enter' && (event.metaKey || event.ctrlKey);
          if (event.key === 'Escape') {
            setDraft(undefined);
            setFailure(undefined);
          } else if (!isDone) return;
          event.preventDefault();
          event.stopPropagation();
          if (isDone) void save();
          session.focusCanvas();
        }}
      />
      {isDrawing && (
        <p className="words__note" role="status">
          <span className="spinner" aria-hidden="true" /> Drawing the text…
        </p>
      )}
      {note && !isDrawing && (
        <p
          className={`words__note${failure ? ' is-problem' : ''}`}
          id={`${id}-note`}
          role={failure ? 'alert' : undefined}
        >
          {failure ? note : `These words cannot be changed here. ${note}`}
        </p>
      )}
    </div>
  );
}
