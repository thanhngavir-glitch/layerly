import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon.js';

const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled), select, textarea, a[href], [tabindex="0"]';

/** Keeps the focus inside while it is open, and gives it back afterwards. */
export function ModalLayer({
  onClose,
  className = '',
  children,
}: {
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const element = layer.current!;
    if (!element.contains(document.activeElement))
      element.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    return () => before?.focus({ preventScroll: true });
  }, []);
  return createPortal(
    <div
      ref={layer}
      // Takes the focus when somebody marks a text, so that the keys still work.
      tabIndex={-1}
      className={`scrim ${className}`.trim()}
      onPointerDown={(event) => event.target === event.currentTarget && close.current()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          close.current();
        }
        if (event.key !== 'Tab') return;
        const all = [...layer.current!.querySelectorAll<HTMLElement>(FOCUSABLE)];
        const [first, last] = [all[0], all.at(-1)];
        if (document.activeElement !== (event.shiftKey ? first : last)) return;
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

export function Dialog({
  title,
  onClose,
  footer,
  isWide = false,
  children,
}: {
  title: string;
  onClose: () => void;
  footer?: ReactNode;
  /** For pictures next to each other. */
  isWide?: boolean;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <ModalLayer onClose={onClose}>
      <div
        className={`dialog${isWide ? ' dialog--wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="dialog__head">
          <h2 className="dialog__title can-mark" id={titleId}>
            {title}
          </h2>
          <button className="icon-btn" type="button" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        <div className="dialog__body can-mark">{children}</div>
        {footer && <div className="dialog__foot">{footer}</div>}
      </div>
    </ModalLayer>
  );
}
