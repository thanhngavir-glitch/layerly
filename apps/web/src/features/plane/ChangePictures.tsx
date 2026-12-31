import type { PsdChange, PsdPicture } from '@design-studio/psd-io';
import { useState } from 'react';
import type { PsdFile } from '../psd-library/library.js';
import { HAS_PICTURES } from './choosing.js';

/** What a layer looked like and what it looks like now. Once is enough when that is the same. */
export function ChangePictures({
  file,
  change: { kind, before, after },
  fromHash,
}: {
  file: PsdFile;
  change: PsdChange;
  /** The content of the older version, if its pictures are still stored. */
  fromHash: string | null;
}) {
  if (!before && !after) return null;
  const urlOf = ({ hash }: PsdPicture, of: string) =>
    `/api/psds/${file.id}/pictures/${hash}?v=${hash}&of=${of}`;
  return (
    <div className="changes__pictures">
      {kind !== 'added' && HAS_PICTURES.includes(kind) && (
        <Side name="Before" url={before && fromHash ? urlOf(before, fromHash) : undefined} />
      )}
      {after && <Side name="After" url={urlOf(after, file.hash)} />}
    </div>
  );
}

function Side({ name, url }: { name: string; url?: string }) {
  const [isGone, setGone] = useState(false);
  return (
    <figure>
      {url && !isGone ? (
        <img src={url} alt={name} loading="lazy" draggable={false} onError={() => setGone(true)} />
      ) : (
        <span>Not stored any more</span>
      )}
      <figcaption>{name}</figcaption>
    </figure>
  );
}
