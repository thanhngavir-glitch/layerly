import { useEffect, useState } from 'react';
import { api, ApiError, errorMessage } from '../../app/api.js';
import { navigate } from '../../app/router.js';
import { changesPath } from './plane-links.js';

/** The code of a PSD may be of another link to the same task, which is the one that counts. */
type Target = { psdId: string; code: string } | { fileId: string; nodeId: string };

/** The server says the same for a code that is unknown and for one of a private file. */
const MAYBE_PRIVATE =
  'If it led to a design file, that file may be private or deleted. Ask its owner to share it.';
const GONE: Record<number, string> = {
  404: 'This link does not exist any more.',
  410: 'This Photoshop file was deleted.',
};

/**
 * `/s/<code>`: asks what the code stands for, and goes there. With `?from=<version>` it is from a
 * comment about changes of a PSD.
 */
export function ShortLinkPage({ code }: { code: string }) {
  const [problem, setProblem] = useState<{ text: string; more?: string }>();
  useEffect(() => {
    let isActive = true;
    api<Target>(`/api/short-links/${encodeURIComponent(code)}`).then(
      (target) => {
        if (!isActive) return;
        const from = Number(new URLSearchParams(window.location.search).get('from'));
        const path =
          'psdId' in target
            ? from
              ? changesPath(target.psdId, target.code, from)
              : `/psd/${target.psdId}`
            : `/editor/${target.fileId}?scene=${encodeURIComponent(target.nodeId)}&link=${encodeURIComponent(code)}`;
        navigate(path, { replace: true });
      },
      (error) => {
        if (!isActive) return;
        const status = error instanceof ApiError ? error.status : 0;
        setProblem({
          text: GONE[status] ?? errorMessage(error),
          ...(status === 404 && { more: MAYBE_PRIVATE }),
        });
      },
    );
    return () => void (isActive = false);
  }, [code]);
  if (!problem) return <div className="notice">Opening…</div>;
  return (
    <div className="notice">
      <p role="alert">{problem.text}</p>
      {problem.more && <p>{problem.more}</p>}
      <button className="btn btn--primary btn--md" type="button" onClick={() => navigate('/files')}>
        Back to files
      </button>
    </div>
  );
}
