import { useState } from 'react';
import { Icon } from '../../ui/Icon.js';
import { versionUrl, type Version } from '../psd-sync/sync-api.js';

/** A small picture of a version, or a sign that there is none. */
export function VersionThumbnail({
  psdId,
  version,
}: {
  psdId: string;
  version: Pick<Version, 'id' | 'hash'>;
}) {
  const url = versionUrl(psdId, version, 'thumbnail');
  const [failed, setFailed] = useState<string>();
  return (
    <span className="review-thumb">
      {failed === url ? (
        <Icon name="image" />
      ) : (
        <img src={url} alt="" loading="lazy" draggable={false} onError={() => setFailed(url)} />
      )}
    </span>
  );
}
