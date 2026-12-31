import { useEffect, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import type { PsdFile } from '../psd-library/library.js';
import { loadChanges, type Comparison } from './plane-links.js';

type Answer = { comparison?: Comparison; error?: string };

/** What is new in a PSD for one of its tasks. It waits until the layers of the PSD are there. */
export function useComparison(
  { hash, status }: Pick<PsdFile, 'hash' | 'status'>,
  code: string | undefined,
  from?: number,
): Answer {
  const [answer, setAnswer] = useState<Answer>({});
  const isReady = status === 'ready' || status === 'failed';
  useEffect(() => {
    setAnswer({});
    if (!code || !isReady) return;
    let isCurrent = true;
    loadChanges(code, from).then(
      (comparison) => isCurrent && setAnswer({ comparison }),
      (error) => isCurrent && setAnswer({ error: errorMessage(error) }),
    );
    return () => void (isCurrent = false);
  }, [code, from, hash, isReady]);
  return answer;
}
