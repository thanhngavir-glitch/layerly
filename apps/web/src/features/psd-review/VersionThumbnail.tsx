import { useState } from 'react';
import { Icon } from '../../ui/Icon.js';
import { versionUrl, type Version } from '../psd-sync/sync-api.js';

/** A small picture, or a sign that there is none. */
export function Thumbnail({ url }: { url?: string }) {
  const [failed, setFailed] = useState<string>();
  return (
    <span className="review-thumb">
      {!url || failed === url ? (
        <Icon name="image" />
      ) : (
        <img src={url} alt="" loading="lazy" draggable={false} onError={() => setFailed(url)} />
      )}
    </span>
  );
}

export const VersionThumbnail = ({
  psdId,
  version,
}: {
  psdId: string;
  version: Pick<Version, 'id' | 'hash'>;
}) => <Thumbnail url={versionUrl(psdId, version, 'thumbnail')} />;
