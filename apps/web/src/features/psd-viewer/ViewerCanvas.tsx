import { isMac, Signal } from '@design-studio/editor-engine';
import { loadCanvasKit } from '@design-studio/renderer-canvaskit';
import { shownFrame } from '@design-studio/psd-render';
import type { Rect } from '@design-studio/psd-io';
import type { Effect } from '@design-studio/effects';
import { useEffect, useRef, useState } from 'react';
import { listenToWheel } from '../../ui/canvas-wheel.js';
import { openMenuAt } from '../../ui/Menu.js';
import { useSignal } from '../../ui/use-signal.js';
import type { PageEffects } from '../psd-effects/page-effects.js';
import type { Point } from './hit-test.js';
import type { Checker } from './stage-painter.js';
import type { PsdViewer } from './viewer.js';

/** Moving less than this is still a click. */
const DRAG_DISTANCE = 4;

const NOT_PICKING = new Signal(undefined);
const CURSORS = { select: 'default', hand: 'grab', comment: 'copy' };

type Drag = {
  start: Point;
  last: Point;
  /** In the document, so that zooming in between does no harm. */
  origin: Point;
  /** ⌘ always selects an area, also on top of layers. */
  isArea: boolean;
  /** `idle` is a drag that does nothing. */
  mode: 'click' | 'area' | 'move' | 'effect' | 'pan' | 'idle';
  /** The effect that is dragged, as it was before. */
  effect?: Effect;
};

/** Reads the squares behind transparent pixels from the theme. */
function readChecker(element: HTMLElement): Checker {
  const style = getComputedStyle(element);
  const read = (token: string) => {
    const hex = style.getPropertyValue(token).trim().slice(1);
    const at = (index: number) => parseInt(hex.slice(index, index + 2), 16);
    return [at(0), at(2), at(4), 255];
  };
  return { light: read('--checker-a'), dark: read('--checker-b') };
}

/** The document in the middle of the page. */
export function ViewerCanvas({
  viewer,
  previewUrl,
  isPanning,
  menuFor,
  effects,
  effectMenuFor,
  onEffect,
  onComment,
}: {
  viewer: PsdViewer;
  previewUrl: string;
  /** While Space is held. */
  isPanning: boolean;
  menuFor: (id: number) => Parameters<typeof openMenuAt>[2];
  effects?: PageEffects;
  effectMenuFor: (effect: Effect) => Parameters<typeof openMenuAt>[2];
  /** An effect was picked on the picture. */
  onEffect: () => void;
  /** A click with the comment tool, in the measures of the document. */
  onComment: (at: Point) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag>(undefined);
  const [failure, setFailure] = useState(false);
  const [isGrabbing, setGrabbing] = useState(false);
  const tool = useSignal(viewer.tool);
  const picking = useSignal(effects?.picking ?? NOT_PICKING);
  const showsLayers = useSignal(viewer.showsLayers);

  useEffect(() => {
    let isActive = true;
    loadCanvasKit()
      .then((ck) => {
        if (isActive) viewer.attach(ck, canvas.current!, readChecker(canvas.current!));
      })
      .catch(() => isActive && setFailure(true));
    return () => {
      isActive = false;
      viewer.detach();
    };
  }, [viewer]);

  useEffect(() => {
    const element = canvas.current!;
    const box = element.parentElement!;
    const { camera } = viewer;
    const measure = () =>
      viewer.resize({
        width: box.clientWidth,
        height: box.clientHeight,
        pixelRatio: window.devicePixelRatio,
      });
    const resize = new ResizeObserver(measure);
    resize.observe(box);
    // Moving the window to another screen, or zooming the page, changes the number of pixels.
    window.addEventListener('resize', measure);
    const stopWheel = listenToWheel(element, camera);
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', measure);
      stopWheel();
    };
  }, [viewer]);

  const pointOf = (event: React.MouseEvent): Point => {
    const { left, top } = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  };
  /** An effect is only hit where it has pixels, so that the layers below can be reached. */
  const pickEffect = (effect: Effect) => {
    effects!.select(effect.id);
    onEffect();
  };
  const pick = async (point: Point, isAdding: boolean) => {
    const place = viewer.camera.screenToWorld(point);
    const node = await viewer.layerAt(place);
    const effect = isAdding ? undefined : effects?.stage.effectAt(place, viewer.nodes, node?.id);
    if (effect) return pickEffect(effect);
    if (!isAdding) effects?.select(undefined);
    if (node) {
      if (isAdding) viewer.toggleSelected(node.id);
      else viewer.select([node.id]);
    } else if (!isAdding) viewer.clear();
  };
  /** While somebody chooses a layer for an effect, the one under the pointer is outlined. */
  const latest = useRef(0);
  const showLayerAt = async (point: Point) => {
    const mine = (latest.current += 1);
    const node = await viewer.layerAt(viewer.camera.screenToWorld(point));
    if (mine === latest.current && effects?.picking.value) viewer.hovered.publish(node?.id);
  };
  const choose = async (point: Point) => {
    const node = await viewer.layerAt(viewer.camera.screenToWorld(point));
    if (node) effects!.finishPicking(node.id);
  };
  const endDrag = () => {
    drag.current = undefined;
    setGrabbing(false);
  };
  /** What a drag does is decided by where it starts. */
  const modeOf = (current: Drag): Drag['mode'] => {
    const { origin, isArea } = current;
    if (tool === 'comment' || picking) return 'pan';
    if (isArea) return 'area';
    // Nobody can see yet what is a layer.
    if (!viewer.showsLayers.value) return 'idle';
    const effect = effects?.at(origin, viewer.loadedLayerAt(origin)?.id);
    if (effect && effects!.mayEdit()) {
      pickEffect(effect);
      current.effect = effect;
      return 'effect';
    }
    effects?.select(undefined);
    return viewer.startMove(origin) ? 'move' : 'area';
  };
  const isHand = tool === 'hand' || isPanning;
  return (
    <div className="viewport">
      {!showsLayers && <PreviewPicture viewer={viewer} url={previewUrl} />}
      <canvas
        ref={canvas}
        className="canvas viewer-canvas"
        tabIndex={0}
        aria-label="Canvas"
        data-shows={showsLayers ? 'layers' : 'preview'}
        style={{
          cursor: isGrabbing ? 'grabbing' : isHand ? 'grab' : picking ? 'crosshair' : CURSORS[tool],
        }}
        onPointerDown={(event) => {
          const opensMenu = isMac() && event.ctrlKey && !event.metaKey;
          if (event.button === 2 || (opensMenu && event.button === 0)) return;
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          const point = pointOf(event);
          const pans = isHand || event.button === 1;
          drag.current = {
            start: point,
            last: point,
            origin: viewer.camera.screenToWorld(point),
            isArea: event.metaKey || event.ctrlKey,
            mode: pans ? 'pan' : 'click',
          };
          setGrabbing(pans);
        }}
        onPointerMove={(event) => {
          const current = drag.current;
          if (!current && picking) void showLayerAt(pointOf(event));
          if (!current) return;
          const point = pointOf(event);
          const { start, last, origin } = current;
          const isFar = Math.hypot(point.x - start.x, point.y - start.y) >= DRAG_DISTANCE;
          if (current.mode === 'click' && isFar) {
            current.mode = modeOf(current);
            setGrabbing(current.mode === 'pan');
          }
          if (current.mode === 'pan') viewer.camera.pan(last.x - point.x, last.y - point.y);
          const now = viewer.camera.screenToWorld(point);
          const by = { x: now.x - origin.x, y: now.y - origin.y };
          // Shift keeps to one direction.
          if (event.shiftKey) by[Math.abs(by.x) > Math.abs(by.y) ? 'y' : 'x'] = 0;
          if (current.mode === 'move') viewer.arrangement.dragBy(by);
          if (current.mode === 'effect') effects?.dragBy(current.effect!, by);
          if (current.mode === 'area')
            viewer.setArea({
              x: Math.min(origin.x, now.x),
              y: Math.min(origin.y, now.y),
              width: Math.abs(origin.x - now.x),
              height: Math.abs(origin.y - now.y),
            });
          current.last = point;
        }}
        onPointerUp={(event) => {
          const isClick = drag.current?.mode === 'click';
          endDrag();
          viewer.arrangement.endDrag();
          effects?.endDrag();
          if (!isClick) return;
          if (picking) void choose(pointOf(event));
          else if (tool === 'comment') onComment(viewer.camera.screenToWorld(pointOf(event)));
          else void pick(pointOf(event), event.shiftKey || event.metaKey || event.ctrlKey);
        }}
        onPointerCancel={() => {
          endDrag();
          viewer.arrangement.cancelDrag();
          effects?.cancelDrag();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          if (picking) return;
          const { clientX, clientY } = event;
          const point = pointOf(event);
          const place = viewer.camera.screenToWorld(point);
          void viewer.layerAt(place).then((node) => {
            const effect = effects?.stage.effectAt(place, viewer.nodes, node?.id);
            if (effect) {
              pickEffect(effect);
              return openMenuAt(clientX, clientY, effectMenuFor(effect));
            }
            if (!node) return;
            if (!viewer.selection.value.ids.has(node.id)) viewer.select([node.id]);
            openMenuAt(clientX, clientY, menuFor(node.id));
          });
        }}
      />
      <SelectionOverlay viewer={viewer} />
      {failure && (
        <div className="viewer-note" role="alert">
          Layers cannot be drawn, because this browser has no WebGL. Turn on hardware acceleration,
          then reload.
        </div>
      )}
    </div>
  );
}

/** Lies below the canvas until the layers are there. */
function PreviewPicture({ viewer, url }: { viewer: PsdViewer; url: string }) {
  const { x, y, zoom } = useSignal(viewer.camera);
  const { width, height } = viewer.bounds;
  return (
    <img
      className="viewer-preview"
      src={url}
      alt=""
      draggable={false}
      style={{ left: -x * zoom, top: -y * zoom, width: width * zoom, height: height * zoom }}
    />
  );
}

/** Outlines of what is selected, on the pixels of the screen. */
function SelectionOverlay({ viewer }: { viewer: PsdViewer }) {
  const { x, y, zoom } = useSignal(viewer.camera);
  const { ids } = useSignal(viewer.selection);
  const area = useSignal(viewer.area);
  const hovered = useSignal(viewer.hovered);
  useSignal(viewer.arrangement.changes);
  useSignal(viewer.arrangement.nodes);
  const onScreen = (rect: Rect) => ({
    x: (rect.x - x) * zoom,
    y: (rect.y - y) * zoom,
    width: rect.width * zoom,
    height: rect.height * zoom,
  });
  const frameOf = (id: number) => {
    const node = viewer.node(id);
    // A group that is empty now still has its layers in the file.
    return node && (shownFrame(node, viewer.isVisible) ?? node.frame);
  };
  const outline = (id: number, className: string) => {
    const frame = frameOf(id);
    if (!frame || frame.width === 0) return null;
    return <rect key={`${className}${id}`} className={className} {...onScreen(frame)} />;
  };
  const frame = area ?? (ids.size > 0 ? viewer.selectedFrame() : undefined);
  const box = frame && onScreen(frame);
  return (
    <>
      <svg className="overlay viewer-overlay" aria-hidden="true">
        {[...ids].map((id) => outline(id, 'outline'))}
        {hovered !== undefined && !ids.has(hovered) && outline(hovered, 'outline is-hovered')}
        {area && <rect className="outline is-area" {...onScreen(area)} />}
      </svg>
      {frame && box && (
        <div className="overlay">
          <div
            className="size-badge"
            data-testid="selection-size"
            style={{ left: box.x + box.width / 2, top: box.y + box.height + 6 }}
          >
            {frame.width} × {frame.height}
          </div>
        </div>
      )}
    </>
  );
}
