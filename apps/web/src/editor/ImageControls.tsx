import type { ImageScaleMode, Paint } from '@design-studio/document';
import type { EditorController } from '@design-studio/editor-engine';
import { cropToFill, placeImage, type Matrix, type Point, type Size } from '@design-studio/geometry';
import { useRef, useState } from 'react';
import { blobUrl } from '../app/blobs.js';
import { Icon } from '../ui/Icon.js';
import { toggleMenu } from '../ui/Menu.js';
import { NumberField } from '../ui/NumberField.js';
import { choosePictures, uploadPicture } from './pictures.js';

type ImageControlsProps = {
  controller: EditorController;
  paint: Paint;
  /** The size of the layer that the picture fills. */
  box: Size;
  onChange: (paint: Paint) => void;
};

const MODES: [ImageScaleMode, string][] = [
  ['FILL', 'Fill'],
  ['FIT', 'Fit'],
  ['CROP', 'Crop'],
  ['TILE', 'Tile'],
];
const PREVIEW = { width: 224, height: 140 };
const MAX_ZOOM = 8;

/** Chooses a picture and how it fills the layer. */
export function ImageControls({ controller, paint, box, onChange }: ImageControlsProps) {
  const { commands } = controller;
  const [picture, setPicture] = useState<Size>();
  const [isUploading, setUploading] = useState(false);
  const hash = paint.type === 'IMAGE' ? paint.imageHash : undefined;
  const mode = paint.scaleMode ?? 'FILL';

  const setMode = (scaleMode: ImageScaleMode) => {
    const next: Paint = { ...paint, scaleMode };
    if (scaleMode === 'CROP' && picture) next.transform ??= cropToFill(box, picture);
    if (scaleMode === 'TILE') next.scale ??= 1;
    onChange(next);
  };
  const choose = async () => {
    const [file] = await choosePictures(false);
    if (!file) return;
    setUploading(true);
    const chosen = await uploadPicture(file);
    setUploading(false);
    if (!chosen) return;
    const next: Paint = {
      ...paint,
      type: 'IMAGE',
      imageHash: chosen.hash,
      scaleMode: mode === 'CROP' ? 'FILL' : mode,
    };
    // A crop belongs to the picture it was made for.
    delete next.transform;
    onChange(next);
  };
  const chooseButton = (
    <button
      className="btn btn--secondary btn--md"
      type="button"
      disabled={isUploading}
      onClick={() => void choose()}
    >
      {isUploading ? 'Uploading…' : 'Choose image…'}
    </button>
  );
  const isCropping = Boolean(hash) && mode === 'CROP';
  const opacity = (
    <NumberField
      label="Opacity"
      suffix="%"
      min={0}
      max={100}
      decimals={0}
      value={paint.opacity * 100}
      onCommit={(percent) => onChange({ ...paint, opacity: percent / 100 })}
    />
  );
  return (
    <>
      <div className="cp__types">
        <button
          className="select"
          type="button"
          aria-label={`Image mode: ${MODES.find(([value]) => value === mode)![1]}`}
          aria-haspopup="menu"
          aria-expanded="false"
          disabled={!hash}
          onClick={(event) =>
            toggleMenu(
              event.currentTarget,
              MODES.map(([value, label]) => ({
                label,
                checked: value === mode,
                run: () => setMode(value),
              })),
            )
          }
        >
          <span>{MODES.find(([value]) => value === mode)![1]}</span>
          <Icon name="chevron-down" />
        </button>
        <span className="spacer" />
        {hash && opacity}
      </div>
      {hash && isCropping && paint.transform && picture ? (
        <CropArea
          hash={hash}
          box={box}
          picture={picture}
          crop={paint.transform}
          onStart={() => commands.beginGesture()}
          onEnd={() => commands.endGesture()}
          onChange={(transform) => onChange({ ...paint, transform })}
        />
      ) : null}
      <div className={`cp__img${hash ? '' : ' cp__img--empty'}`} hidden={isCropping}>
        {hash && (
          <img
            src={blobUrl(hash)}
            alt="The picture that fills the layer"
            draggable={false}
            style={{ width: '100%', height: '100%', objectFit: mode === 'FILL' ? 'cover' : 'contain' }}
            onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) =>
              setPicture({ width, height })
            }
          />
        )}
        {chooseButton}
      </div>
      {isCropping && <div className="cp__replace">{chooseButton}</div>}
      {hash && mode === 'TILE' && (
        <div className="cp__adjust">
          <span>Tile size</span>
          <NumberField
            label="Tile size"
            suffix="%"
            min={1}
            max={1000}
            decimals={0}
            value={(paint.scale ?? 1) * 100}
            onCommit={(percent) => onChange({ ...paint, scale: percent / 100 })}
            onScrubStart={() => commands.beginGesture()}
            onScrubEnd={() => commands.endGesture()}
          />
        </div>
      )}
    </>
  );
}

type CropAreaProps = {
  hash: string;
  box: Size;
  picture: Size;
  crop: Matrix;
  onStart: () => void;
  onEnd: () => void;
  onChange: (crop: Matrix) => void;
};

/** Shows the layer with its picture, which can be dragged and made larger. */
function CropArea({ hash, box, picture, crop, onStart, onEnd, onChange }: CropAreaProps) {
  const last = useRef<Point>(undefined);
  const scale = Math.min(PREVIEW.width / box.width, PREVIEW.height / box.height);
  const view = { width: box.width * scale, height: box.height * scale };
  const [across, , , down, x, y] = placeImage({ mode: 'CROP', transform: crop }, view, picture);
  const whole = cropToFill(box, picture);
  const zoom = whole[0] / crop[0];

  /** The visible part never leaves the picture. */
  const show = (width: number, height: number, left: number, top: number) => {
    const within = (value: number, size: number) => Math.max(0, Math.min(1 - size, value));
    onChange([width, 0, 0, height, within(left, width), within(top, height)]);
  };
  const setZoom = (next: number) => {
    const [width, height] = [whole[0] / next, whole[3] / next];
    show(width, height, crop[4] + (crop[0] - width) / 2, crop[5] + (crop[3] - height) / 2);
  };
  return (
    <>
      <div style={{ display: 'grid', placeItems: 'center', margin: 'var(--sp-4)', height: PREVIEW.height }}>
        <div
          className="cp__crop"
          data-testid="crop-area"
          style={view}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            last.current = { x: event.clientX, y: event.clientY };
            onStart();
          }}
          onPointerMove={(event) => {
            if (!last.current) return;
            const moved = {
              x: ((event.clientX - last.current.x) / view.width) * crop[0],
              y: ((event.clientY - last.current.y) / view.height) * crop[3],
            };
            last.current = { x: event.clientX, y: event.clientY };
            show(crop[0], crop[3], crop[4] - moved.x, crop[5] - moved.y);
          }}
          onLostPointerCapture={() => {
            last.current = undefined;
            onEnd();
          }}
        >
          <img
            src={blobUrl(hash)}
            alt="The part of the picture that is shown"
            draggable={false}
            style={{
              position: 'absolute',
              left: x,
              top: y,
              width: picture.width * across,
              height: picture.height * down,
              maxWidth: 'none',
              pointerEvents: 'none',
            }}
          />
        </div>
      </div>
      <div className="cp__adjust">
        <label htmlFor="crop-zoom">Zoom</label>
        <input
          id="crop-zoom"
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={Math.max(1, zoom)}
          onPointerDown={onStart}
          onPointerUp={onEnd}
          onChange={(event) => setZoom(Number(event.target.value))}
        />
      </div>
    </>
  );
}
