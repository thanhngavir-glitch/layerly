import { useSyncExternalStore } from 'react';
import type { Signal } from '@design-studio/editor-engine';

/** Renders again whenever the signal changes. */
export function useSignal<T>(signal: Signal<T>): T {
  return useSyncExternalStore(signal.subscribe, signal.get);
}
