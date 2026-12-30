import { useEffect, useLayoutEffect } from 'react';
import { unmarkOnPress } from './marked-text.js';

/** Sets the title of the window and the body class the styles of a page hang on. */
export function usePage(title: string | undefined, bodyClass: 'login' | 'files' | 'editor'): void {
  useLayoutEffect(() => {
    document.title = title ? `${title} · Layerly` : 'Layerly';
  }, [title]);
  useLayoutEffect(() => {
    document.body.classList.add(bodyClass);
    return () => document.body.classList.remove(bodyClass);
  }, [bodyClass]);
  useEffect(() => (bodyClass === 'editor' ? unmarkOnPress() : undefined), [bodyClass]);
}
