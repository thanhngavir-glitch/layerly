import { deletedIn, timeAgo } from '../../files/relative-time.js';
import type { Version } from './sync-api.js';

/** Goes into the line with the number of a version. */
export function VersionBadges({ version }: { version: Version }) {
  return (
    <>
      {version.isCurrent && <span className="badge badge--accent">Newest</span>}
      {version.isPicked && <span className="badge badge--accent">Picked</span>}
      {version.isConflict && <span className="badge">Kept from a conflict</span>}
    </>
  );
}

/** Who picked a version, or how long one that was not picked is still there. */
export function PickNote({ version }: { version: Version }) {
  const { pickedAt, pickedBy, expiresAt } = version;
  if (pickedAt)
    return (
      <small>
        Picked by {pickedBy?.name ?? 'somebody'} · {timeAgo(pickedAt)}
      </small>
    );
  if (!expiresAt) return null;
  return (
    <small className="version-expiry" title={new Date(expiresAt).toLocaleString('en')}>
      {deletedIn(expiresAt)}
    </small>
  );
}
