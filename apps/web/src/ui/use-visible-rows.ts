import { useCallback, useLayoutEffect, useState, type RefObject } from 'react';

/** Rows outside of the visible part, so that quick scrolling does not show gaps. */
const OVERSCAN = 8;

/** Which rows of a long list are worth drawing. `update` has to be called when it scrolls. */
export function useVisibleRows(scroller: RefObject<HTMLElement | null>, rowHeight: number) {
  const [view, setView] = useState({ first: 0, count: 40 });
  const update = useCallback(() => {
    const { scrollTop, clientHeight } = scroller.current!;
    const first = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN);
    const count = Math.ceil(clientHeight / rowHeight) + OVERSCAN * 2;
    setView((old) => (old.first === first && old.count === count ? old : { first, count }));
  }, [scroller, rowHeight]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(update);
    observer.observe(scroller.current!);
    return () => observer.disconnect();
  }, [scroller, update]);
  return { view, update };
}
