import type { PsdNode } from '@design-studio/psd-io';
import { Icon } from '../../ui/Icon.js';
import { useSignal } from '../../ui/use-signal.js';
import { canDragOut, setDownload, type PictureLink } from './drag-out.js';
import { hasPicture } from './node-picture.js';
import type { PsdViewer } from './viewer.js';

/**
 * The picture of the selected layer or group as a file: trimmed, at its own size. It can be
 * dragged to the desktop where the browser can do that, and downloaded everywhere.
 */
export function LayerPicture({
  viewer,
  node,
  link,
  onDownload,
}: {
  viewer: PsdViewer;
  node: PsdNode;
  /** Missing when it has to be put together first, which a drag cannot wait for. */
  link?: PictureLink;
  onDownload: (id: number) => void;
}) {
  useSignal(viewer.arrangement.changes);
  if (!hasPicture(viewer, node.id)) return null;
  const { picture } = node;
  const isDraggable = link !== undefined && canDragOut();
  let hint = picture ? `${picture.width} × ${picture.height} PNG` : 'Trimmed PNG';
  if (isDraggable) hint = 'Drag to the desktop';
  else if (!link) hint = 'PNG of how it is arranged now';
  return (
    <div
      className="layer-picture"
      role="group"
      aria-label="Picture of the layer"
      draggable={isDraggable}
      onDragStart={(event) => {
        if (!link) return;
        event.dataTransfer.effectAllowed = 'copy';
        setDownload(event.dataTransfer, link);
      }}
    >
      <span className={`layer-picture__thumb${picture ? '' : ' is-group'}`}>
        {picture ? (
          <img src={viewer.urlOf(picture.hash)} alt="" draggable={false} />
        ) : (
          <Icon name="folder" />
        )}
      </span>
      <span className="layer-picture__text">
        <span>{node.name}</span>
        <small>{hint}</small>
      </span>
      <button
        className="icon-btn"
        type="button"
        aria-label="Download PNG"
        data-tip="Download PNG"
        onClick={() => onDownload(node.id)}
      >
        <Icon name="download" />
      </button>
    </div>
  );
}
