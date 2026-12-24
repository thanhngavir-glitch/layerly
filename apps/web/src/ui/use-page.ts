import { useLayoutEffect } from 'react';

/** Sets the title of the window and the body class the styles of a page hang on. */
export function usePage(title: string | undefined, bodyClass: 'login' | 'files' | 'editor'): void {
  useLayoutEffect(() => {
    document.title = title ? `${title} · Design Studio` : 'Design Studio';
  }, [title]);
  useLayoutEffect(() => {
    document.body.classList.add(bodyClass);
    return () => document.body.classList.remove(bodyClass);
  }, [bodyClass]);
}
