import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { PersonRef } from '../app/comments-api.js';
import { Avatar, personColor } from '../ui/Avatar.js';
import { Icon } from '../ui/Icon.js';
import { place } from '../ui/placement.js';
import { mentionAt, suggestPeople } from './mentions.js';

/** What browsers report for a key that an input method is still working on. */
const COMPOSING_KEY_CODE = 229;

type CommentFieldProps = {
  label: string;
  placeholder?: string;
  initial: string;
  people: readonly PersonRef[];
  onChange?: (text: string) => void;
  /** Returns whether it was sent. The text stays when it was not. */
  onSend: (text: string) => Promise<boolean>;
  onEscape?: () => void;
};

/** Where a comment is typed. Enter sends it, and @ offers the people to name. */
export function CommentField(props: CommentFieldProps) {
  const { label, placeholder, initial, people, onChange, onSend, onEscape } = props;
  const field = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(initial);
  const [caret, setCaret] = useState(initial.length);
  const [picked, setPicked] = useState(0);
  const [dismissed, setDismissed] = useState<number>();
  const [isSending, setSending] = useState(false);

  const mention = mentionAt(text, caret);
  const found =
    mention && mention.start !== dismissed ? suggestPeople(people, mention.query) : [];
  // A name that is already complete needs no list, and Enter should send.
  const suggestions = found.length === 1 && found[0]!.name === mention?.query ? [] : found;
  const active = Math.min(picked, suggestions.length - 1);

  useLayoutEffect(() => {
    const element = field.current!;
    element.focus({ preventScroll: true });
    element.setSelectionRange(initial.length, initial.length);
  }, []);
  useLayoutEffect(() => {
    const element = field.current!;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`;
  }, [text]);
  useLayoutEffect(() => {
    if (list.current) place(list.current, field.current!.getBoundingClientRect(), 'bottom-start');
  });

  const change = (next: string, position: number) => {
    setText(next);
    setCaret(position);
    setPicked(0);
    if (!next.includes('@')) setDismissed(undefined);
    onChange?.(next);
  };
  const choose = ({ name }: PersonRef) => {
    const { start } = mention!;
    const before = `${text.slice(0, start)}@${name} `;
    change(before + text.slice(caret).replace(/^ /, ''), before.length);
    requestAnimationFrame(() => field.current?.setSelectionRange(before.length, before.length));
  };
  const send = async () => {
    if (!text.trim() || isSending) return;
    setSending(true);
    const isSent = await onSend(text.trim());
    if (!field.current) return;
    setSending(false);
    if (isSent) change('', 0);
    field.current.focus({ preventScroll: true });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const { key, shiftKey, nativeEvent } = event;
    if (nativeEvent.isComposing || nativeEvent.keyCode === COMPOSING_KEY_CODE) return;
    const count = suggestions.length;
    if (count > 0) {
      const handled: Record<string, () => void> = {
        ArrowDown: () => setPicked((active + 1) % count),
        ArrowUp: () => setPicked((active + count - 1) % count),
        Enter: () => choose(suggestions[active]!),
        Tab: () => choose(suggestions[active]!),
        Escape: () => setDismissed(mention!.start),
      };
      if (handled[key]) {
        event.preventDefault();
        event.stopPropagation();
        return handled[key]();
      }
    }
    if (key === 'Enter' && !shiftKey) {
      event.preventDefault();
      void send();
    } else if (key === 'Escape' && onEscape) {
      event.stopPropagation();
      onEscape();
    }
  };

  return (
    <div className="thread__compose">
      <textarea
        ref={field}
        rows={1}
        maxLength={5000}
        aria-label={label}
        aria-autocomplete="list"
        placeholder={placeholder}
        value={text}
        readOnly={isSending}
        onChange={({ target }) => change(target.value, target.selectionStart)}
        onSelect={({ currentTarget }) => setCaret(currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
      />
      <button
        className="icon-btn send"
        type="button"
        aria-label={label === 'Reply' ? 'Send reply' : 'Save comment'}
        disabled={!text.trim() || isSending}
        onClick={() => void send()}
      >
        <Icon name="arrow-up" />
      </button>
      {suggestions.length > 0 && (
        <div
          ref={list}
          className="menu menu--compact mention-list"
          role="listbox"
          aria-label="People"
          // The focus stays in the text.
          onPointerDown={(event) => event.preventDefault()}
        >
          {suggestions.map((person, index) => (
            <button
              key={person.id}
              className={`menu__item${index === active ? ' is-active' : ''}`}
              type="button"
              role="option"
              aria-selected={index === active}
              tabIndex={-1}
              onPointerEnter={() => setPicked(index)}
              onClick={() => choose(person)}
            >
              <Avatar name={person.name} color={personColor(person.id)} className="avatar--sm" />
              <span className="label">{person.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
