import { useEffect, useMemo, useRef, useState } from 'react';
import { showToast } from '../../ui/Toast.js';
import { watchLibrary } from '../psd-library/live-updates.js';
import type { PsdViewer } from '../psd-viewer/viewer.js';
import { EffectStore } from './effect-store.js';
import { effectsApi } from './effects-api.js';
import { PageEffects } from './page-effects.js';
import { Playback, startsPlaying } from './playback.js';

export type FileEffects = { store: EffectStore; playback: Playback };

/** The effects on one file, as they are right now. They stay while versions of it come and go. */
export function useEffects(psdId: string, folderId?: string): FileEffects {
  const effects = useMemo(
    () => ({
      store: new EffectStore(effectsApi(psdId), showToast),
      playback: new Playback(startsPlaying()),
    }),
    [psdId],
  );
  const folder = useRef(folderId);
  folder.current = folderId;
  useEffect(() => {
    effects.store.load();
    return watchLibrary(({ projectId, about }) => {
      const isElsewhere = projectId && folder.current && projectId !== folder.current;
      if (about !== 'comments' && !isElsewhere) effects.store.load();
    });
  }, [effects]);
  return effects;
}

/** Puts them on the stage of the version that is open. */
export function usePageEffects(
  viewer: PsdViewer | undefined,
  { store, playback }: FileEffects,
  mayEdit: boolean,
): PageEffects | undefined {
  const [page, setPage] = useState<PageEffects>();
  const allowed = useRef(mayEdit);
  allowed.current = mayEdit;
  useEffect(() => {
    if (!viewer) return;
    const opened = new PageEffects(viewer, store, playback, () => allowed.current);
    setPage(opened);
    return () => {
      opened.dispose();
      setPage(undefined);
    };
  }, [viewer, store, playback]);
  return page;
}
