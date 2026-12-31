import type { HTMLAttributes } from 'react';
import { Icon } from '../../ui/Icon.js';
import type { MenuItem } from '../../ui/Menu.js';
import { EffectsChip } from '../psd-effects/EffectsChip.js';
import { ChangeChip } from '../plane/ChangeChip.js';
import { CommentsChip } from '../psd-review/CommentCount.js';
import { EditingNote, LinkChip } from '../psd-sync/index.js';
import { counted, fileUrl, formatBytes, type PsdFile } from './library.js';
import { MoreButton, PlaceNote } from './parts.js';

/** A Photoshop file in a grid. Everything else that is given goes to the card itself. */
export function FileCard({
  file,
  place,
  isSelected,
  menu,
  ...props
}: {
  file: PsdFile;
  /** Where it is, when that is not clear from the page. */
  place?: string;
  isSelected: boolean;
  menu: () => MenuItem[];
} & HTMLAttributes<HTMLElement>) {
  return (
    <article
      className={`fcard${isSelected ? ' is-selected' : ''}`}
      aria-label={`${file.name}, Photoshop file`}
      data-status={file.status}
      {...props}
    >
      <div className="fcard__thumb">
        <Picture file={file} />
      </div>
      <div className="fcard__info">
        <PsdBadge />
        <div className="fcard__text">
          <span className="fcard__name">{file.name}</span>
          {place && <PlaceNote place={place} />}
          <span className="fcard__meta">{factsOf(file)}</span>
          <span className="fcard__work">
            <ChangeChip psd={file} />
            <EditingNote psd={file} />
            <LinkChip psdId={file.id} />
            <CommentsChip psd={file} />
            <EffectsChip psd={file} />
          </span>
        </div>
        <MoreButton name={file.name} items={menu} />
      </div>
    </article>
  );
}

export function PsdBadge() {
  return (
    <span className="ftype ftype--psd" aria-hidden="true">
      <Icon name="layers" />
    </span>
  );
}

function factsOf(file: PsdFile): string {
  if (file.status === 'failed') return file.error ?? 'This file cannot be shown.';
  const size = formatBytes(file.size);
  if (file.status !== 'ready') return size;
  return `${file.width} × ${file.height} · ${counted(file.layerCount ?? 0, 'layer')} · ${size}`;
}

const STATUS = {
  queued: 'Waiting to be processed',
  processing: 'Processing…',
  ready: 'Ready',
  failed: 'Failed',
};

export function Status({ file }: { file: PsdFile }) {
  return (
    <span className={`psd-status is-${file.status}`} data-tip={file.error ?? undefined}>
      {file.status === 'processing' && <span className="spinner" aria-hidden="true" />}
      {file.status === 'failed' && <Icon name="triangle-alert" />}
      {STATUS[file.status]}
    </span>
  );
}

/** The picture, or why there is none yet. */
export function Picture({ file }: { file: PsdFile }) {
  if (file.status !== 'ready') return <Status file={file} />;
  return (
    <img
      className="thumb"
      src={fileUrl(file, 'thumbnail')}
      alt=""
      draggable={false}
      loading="lazy"
    />
  );
}
