import { useEffect, useState } from 'react';
import { api, ApiError, errorMessage } from '../../app/api.js';
import { navigate } from '../../app/router.js';

type Target = { psdId: string } | { fileId: string; nodeId: string };

const GONE: Record<number, string> = {
  404: 'This link does not exist any more.',
  410: 'This Photoshop file was deleted.',
};

/** `/s/<code>`: asks what the code stands for, and goes there. */
export function ShortLinkPage({ code }: { code: string }) {
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    let isActive = true;
    api<Target>(`/api/short-links/${encodeURIComponent(code)}`).then(
      (target) => {
        if (!isActive) return;
        const path =
          'psdId' in target
            ? `/psd/${target.psdId}`
            : `/editor/${target.fileId}?scene=${encodeURIComponent(target.nodeId)}&link=${encodeURIComponent(code)}`;
        navigate(path, { replace: true });
      },
      (error) => {
        if (!isActive) return;
        setProblem((error instanceof ApiError && GONE[error.status]) || errorMessage(error));
      },
    );
    return () => void (isActive = false);
  }, [code]);
  if (!problem) return <div className="notice">Opening…</div>;
  return (
    <div className="notice">
      <p role="alert">{problem}</p>
      <button className="btn btn--primary btn--md" type="button" onClick={() => navigate('/files')}>
        Back to files
      </button>
    </div>
  );
}
