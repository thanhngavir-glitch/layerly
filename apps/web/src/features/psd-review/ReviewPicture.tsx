import { Camera } from '@design-studio/editor-engine';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { CommentPin } from '../../editor/CommentPin.js';
import { Icon, type IconName } from '../../ui/Icon.js';
import { listenToWheel } from '../../ui/canvas-wheel.js';
import { useSignal } from '../../ui/use-signal.js';
import type { PicturePlace, PsdThread } from './reviews-api.js';

/** Moving less than this is still a click. */
const DRAG_DISTANCE = 4;
/** Room around the picture, also for the pins at its edges. */
const PADDING = 48;
/** Small pictures are enlarged to be seen, but not until they are only squares. */
const MAX_FIT_ZOOM = 4;

type Size = { width: number; height: number };
type Drag = { startX: number; startY: number; x: number; y: number; isMoving: boolean };

/** A version as a large picture with the pins of its threads. */
export function ReviewPicture({
  url,
  label,
  threads,
  openId,
  draft,
  onOpen,
  onPlace,
  canPlace,
  missing,
}: {
  url: string;
  label: string;
  /** Those that have a place in the picture. */
  threads: readonly PsdThread[];
  openId?: string;
  /** Where a new thread is going to be. */
  draft?: PicturePlace;
  /** Without a thread, the one that is open is closed. */
  onOpen: (threadId?: string) => void;
  onPlace: (place: PicturePlace) => void;
  /** Whether a click starts a thread. */
  canPlace: boolean;
  /** What is shown when there is no picture. */
  missing: ReactNode;
}) {
  const [camera] = useState(() => new Camera());
  const { x, y, zoom } = useSignal(camera);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>(undefined);
  const [size, setSize] = useState<Size>();
  const [shown, setShown] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const [isGrabbing, setGrabbing] = useState(false);
  /** Until the person moves the picture it always fills the space. */
  const isFitted = useRef(true);

  const viewOf = (): Size => ({
    width: box.current!.clientWidth,
    height: box.current!.clientHeight,
  });
  const fit = () => {
    // The browser may still report the size of a picture that was just taken away.
    if (!size || !box.current) return;
    camera.fit({ x: 0, y: 0, ...size }, viewOf(), PADDING, MAX_FIT_ZOOM);
    isFitted.current = true;
  };
  // Versions of one size stay where they are, so that they can be compared.
  useLayoutEffect(fit, [size?.width, size?.height]);
  const latestFit = useRef(fit);
  latestFit.current = fit;
  useEffect(() => {
    const element = box.current!;
    const resize = new ResizeObserver(() => isFitted.current && latestFit.current());
    resize.observe(element);
    const stopWheel = listenToWheel(element, camera, (input) => {
      isFitted.current = false;
      camera.wheel(input);
    });
    return () => {
      resize.disconnect();
      stopWheel();
    };
  }, [camera]);
  const step = (direction: 1 | -1) => {
    const { width, height } = viewOf();
    isFitted.current = false;
    camera.step(direction, { x: width / 2, y: height / 2 });
  };

  const isReady = shown === url && size !== undefined;
  const endDrag = () => {
    drag.current = undefined;
    setGrabbing(false);
  };
  const onPointerDown = (event: PointerEvent) => {
    if (event.button > 1) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const { clientX, clientY } = event;
    const isMoving = event.button === 1;
    drag.current = { startX: clientX, startY: clientY, x: clientX, y: clientY, isMoving };
    setGrabbing(isMoving);
  };
  const onPointerMove = ({ clientX, clientY }: PointerEvent) => {
    const { current } = drag;
    if (!current) return;
    const distance = Math.hypot(clientX - current.startX, clientY - current.startY);
    if (!current.isMoving && distance < DRAG_DISTANCE) return;
    current.isMoving = true;
    isFitted.current = false;
    setGrabbing(true);
    camera.pan(current.x - clientX, current.y - clientY);
    [current.x, current.y] = [clientX, clientY];
  };
  const onPointerUp = (event: PointerEvent) => {
    const { current } = drag;
    endDrag();
    if (!current || current.isMoving || !isReady) return;
    const { left, top } = event.currentTarget.getBoundingClientRect();
    const at = camera.screenToWorld({ x: event.clientX - left, y: event.clientY - top });
    const place = { x: at.x / size.width, y: at.y / size.height };
    const isInside = [place.x, place.y].every((share) => share >= 0 && share <= 1);
    if (isInside) onPlace(place);
    else onOpen(undefined);
  };
  const styleOf = (place: PicturePlace) => {
    const at = camera.worldToScreen({ x: place.x * size!.width, y: place.y * size!.height });
    return { left: at.x, top: at.y };
  };
  const button = (icon: IconName, name: string, run: () => void) => (
    <button
      className="tool"
      type="button"
      aria-label={name}
      data-tip={name}
      data-tip-place="top-center"
      onClick={run}
    >
      <Icon name={icon} />
    </button>
  );

  return (
    <>
      <div ref={box} className="review-picture">
        <div
          className={`viewport${canPlace ? ' can-place' : ''}${isGrabbing ? ' is-grabbing' : ''}`}
          data-testid="review-picture"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={endDrag}
        >
          {failed !== url && (
            <img
              key={url}
              className="viewer-preview"
              src={url}
              alt={label}
              draggable={false}
              style={
                isReady
                  ? {
                      left: -x * zoom,
                      top: -y * zoom,
                      width: size.width * zoom,
                      height: size.height * zoom,
                    }
                  : { visibility: 'hidden' }
              }
              onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => {
                setSize({ width, height });
                setShown(url);
              }}
              onError={() => setFailed(url)}
            />
          )}
        </div>
        {isReady && (
          <div className="overlay" role="group" aria-label="Comment pins">
            {threads.map((thread) => (
              <CommentPin
                key={thread.id}
                thread={thread}
                style={styleOf({ x: thread.x!, y: thread.y! })}
                isOpen={thread.id === openId}
                onClick={() => onOpen(thread.id === openId ? undefined : thread.id)}
              />
            ))}
            {draft && (
              <span className="pin is-new is-active" style={styleOf(draft)}>
                <Icon name="message-circle" />
              </span>
            )}
          </div>
        )}
      </div>
      {failed === url && missing}
      {failed !== url && !isReady && (
        <div className="notice viewer-stage-note" role="status">
          <span className="spinner" aria-hidden="true" />
          <p>Loading the picture…</p>
        </div>
      )}
      {isReady && (
        <div className="toolbar" role="toolbar" aria-label="Zoom">
          {button('minus', 'Zoom out', () => step(-1))}
          {button('plus', 'Zoom in', () => step(1))}
          {button('maximize-2', 'Zoom to fit', fit)}
        </div>
      )}
    </>
  );
}
