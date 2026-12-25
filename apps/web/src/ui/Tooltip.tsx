import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { place, type Placement } from './placement.js';

type Tip = {
  target: HTMLElement;
  text: string;
  keys?: string;
  note?: string;
  placement: Placement;
};
const DELAY_MS = 450;

/**
 * Shows the `data-tip` of whatever the pointer rests on, with its shortcut from
 * `data-keys` and a second line from `data-tip-note`.
 */
export function TooltipHost() {
  const [tip, setTip] = useState<Tip>();
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let target: HTMLElement | null = null;
    const hide = () => {
      clearTimeout(timer);
      setTip(undefined);
    };
    const onOver = (event: PointerEvent) => {
      const next = (event.target as Element).closest?.<HTMLElement>('[data-tip]') ?? null;
      if (next === target) return;
      target = next;
      hide();
      if (!next || event.pointerType === 'touch') return;
      timer = setTimeout(() => {
        if (!next.isConnected || next.getAttribute('aria-expanded') === 'true') return;
        const { tip: text, keys, tipNote: note, tipPlace } = next.dataset;
        const placement = (tipPlace as Placement | undefined) ?? 'bottom-center';
        setTip({ target: next, text: text!, keys, note, placement });
      }, DELAY_MS);
    };
    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('keydown', hide, true);
    return () => {
      hide();
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('keydown', hide, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (tip) place(element.current!, tip.target.getBoundingClientRect(), tip.placement, 6);
  }, [tip]);
  if (!tip) return null;
  return createPortal(
    <div ref={element} className="tooltip" role="tooltip">
      {tip.text}
      {tip.keys && <span className="kbd-hint">{tip.keys}</span>}
      {tip.note && <span className="tooltip__note">{tip.note}</span>}
    </div>,
    document.body,
  );
}
