import type { PointerInput } from '@design-studio/editor-engine';
import { CanvasKitRenderer } from '@design-studio/renderer-canvaskit';
import { useEffect, useRef, useState } from 'react';
import { openMenuAt } from '../ui/Menu.js';
import { useSignal } from '../ui/use-signal.js';
import latin400 from '../styles/fonts/inter-latin-400-normal.woff2?url';
import latinExt400 from '../styles/fonts/inter-latin-ext-400-normal.woff2?url';
import vietnamese400 from '../styles/fonts/inter-vietnamese-400-normal.woff2?url';
import latin600 from '../styles/fonts/inter-latin-600-normal.woff2?url';
import latinExt600 from '../styles/fonts/inter-latin-ext-600-normal.woff2?url';
import vietnamese600 from '../styles/fonts/inter-vietnamese-600-normal.woff2?url';
import { CommentLayer } from './CommentLayer.js';
import { canvasItems, layerItems } from './menus.js';
import { DOCUMENT_FONTS } from './fonts.js';
import { loadPicture, placePictures } from './pictures.js';
import type { EditorSession } from './session.js';
import { TextInput } from './TextInput.js';

const FONTS = {
  regular: [latin400, latinExt400, vietnamese400],
  bold: [latin600, latinExt600, vietnamese600],
};
const LINE_HEIGHT = 16;
const CLICK_INTERVAL_MS = 400;
const CLICK_DISTANCE = 4;
const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9a8 8 0 0 1 10 10M5 9l3.5-3M5 9l3.5 3M15 19l-3-3.5M15 19l3-3.5" stroke="#fff" stroke-width="4"/><path d="M5 9a8 8 0 0 1 10 10M5 9l3.5-3M5 9l3.5 3M15 19l-3-3.5M15 19l3-3.5" stroke="#111" stroke-width="1.75"/></svg>',
)}") 11 12, crosshair`;

/** The drawing area. It paints outside React and passes input on to the controller. */
export function CanvasView({ session }: { session: EditorSession }) {
  const { controller } = session;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failure, setFailure] = useState<string>();
  const cursor = useSignal(controller.cursor);
  const isLoaded = useSignal(session.isLoaded);
  useSignal(controller.modes);
  const { textEditing } = controller;

  useEffect(() => {
    const element = canvas.current!;
    session.canvas = element;
    const renderer = new CanvasKitRenderer({
      fonts: FONTS,
      documentFonts: DOCUMENT_FONTS,
      onFontsChanged: session.onFontsChanged,
      loadPicture,
      onPictureLoaded: session.onPictureLoaded,
      onInvalidated: session.schedule,
    });
    let detach: (() => void) | undefined;
    let isActive = true;
    renderer
      .init(element, { colorSpace: controller.store.colorProfile })
      .then(() => {
        if (isActive) detach = session.attachRenderer(renderer);
      })
      .catch(() => isActive && setFailure('This browser cannot draw the canvas. Turn on WebGL or hardware acceleration, then reload.'));
    return () => {
      isActive = false;
      detach?.();
      renderer.dispose();
    };
  }, [session]);

  useEffect(() => {
    const element = canvas.current!;
    const box = element.parentElement!;
    const resize = new ResizeObserver(() =>
      controller.resizeView({ width: box.clientWidth, height: box.clientHeight }),
    );
    resize.observe(box);
    // Moving the window to a screen with another density changes the drawing buffer.
    let density: MediaQueryList;
    const watchDensity = () => {
      density = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      density.addEventListener('change', onDensity, { once: true });
      controller.invalidate();
    };
    const onDensity = () => watchDensity();
    watchDensity();

    const at = (event: MouseEvent) => {
      const { left, top } = element.getBoundingClientRect();
      return { x: event.clientX - left, y: event.clientY - top };
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? LINE_HEIGHT
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? box.clientHeight
            : 1;
      controller.wheel({
        ...at(event),
        deltaX: event.deltaX * unit,
        deltaY: event.deltaY * unit,
        mod: event.ctrlKey || event.metaKey,
        shift: event.shiftKey,
      });
    };
    // Safari reports pinching with its own events instead of wheel events.
    let pinchZoom = 1;
    const onPinch = (event: Event) => {
      event.preventDefault();
      if (event.type === 'gesturestart') pinchZoom = controller.camera.value.zoom;
      if (event.type !== 'gesturechange') return;
      const { scale } = event as Event & { scale: number };
      controller.camera.zoomTo(pinchZoom * scale, at(event as MouseEvent));
    };
    const pinchEvents = ['gesturestart', 'gesturechange', 'gestureend'];
    // On the box, so that scrolling goes on when a comment pin comes under the pointer.
    box.addEventListener('wheel', onWheel, { passive: false });
    for (const type of pinchEvents) box.addEventListener(type, onPinch);
    return () => {
      resize.disconnect();
      density.removeEventListener('change', onDensity);
      box.removeEventListener('wheel', onWheel);
      for (const type of pinchEvents) box.removeEventListener(type, onPinch);
    };
  }, [controller]);

  const lastPress = useRef({ x: 0, y: 0, time: -Infinity, clicks: 0 });
  const inputOf = (event: React.MouseEvent): PointerInput => {
    const { left, top } = event.currentTarget.getBoundingClientRect();
    return {
      x: event.clientX - left,
      y: event.clientY - top,
      button: event.button > 0 ? event.button : 0,
      clicks: lastPress.current.clicks,
      shift: event.shiftKey,
      alt: event.altKey,
      mod: session.mac ? event.metaKey : event.ctrlKey,
    };
  };
  /** Pointer events do not say whether a press belongs to a double click. */
  const countClicks = ({ clientX: x, clientY: y, timeStamp: time }: React.PointerEvent) => {
    const last = lastPress.current;
    const isRepeated =
      time - last.time < CLICK_INTERVAL_MS && Math.hypot(x - last.x, y - last.y) < CLICK_DISTANCE;
    lastPress.current = { x, y, time, clicks: isRepeated ? last.clicks + 1 : 1 };
  };

  if (failure)
    return (
      <div className="notice" role="alert">
        <h1>The canvas cannot be shown</h1>
        <p>{failure}</p>
      </div>
    );
  return (
    <div className="viewport">
      <canvas
        ref={canvas}
        className="canvas"
        tabIndex={0}
        aria-label="Canvas"
        style={{ cursor: cursor === 'rotate' ? ROTATE_CURSOR : cursor }}
        onPointerDown={(event) => {
          if (!isLoaded) return;
          // On macOS, Ctrl and click is a right click.
          if (event.button === 2 || (session.mac && event.ctrlKey)) return;
          event.preventDefault();
          // A text field that is being edited saves its value first, for the old selection.
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          countClicks(event);
          controller.pointerDown(inputOf(event));
          if (controller.textEditing) session.focusCanvas();
        }}
        // The focus was set above and may be in the text that is being edited.
        onMouseDown={(event) => event.preventDefault()}
        onPointerMove={(event) => controller.pointerMove(inputOf(event))}
        onPointerUp={(event) => controller.pointerUp(inputOf(event))}
        onPointerCancel={() => controller.cancelGesture()}
        onPointerLeave={() => controller.pointerLeave()}
        onContextMenu={(event) => {
          event.preventDefault();
          if (!isLoaded) return;
          event.currentTarget.focus({ preventScroll: true });
          const point = inputOf(event);
          const items =
            controller.contextTarget(point, point.mod) === 'layer'
              ? layerItems(session, point)
              : canvasItems(session, point);
          openMenuAt(event.clientX, event.clientY, items);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }}
        onDrop={(event) => {
          // Without this the browser would leave the file and open the dropped one.
          event.preventDefault();
          if (!isLoaded) return;
          const at = controller.camera.screenToWorld(inputOf(event));
          void placePictures(session, [...event.dataTransfer.files], at);
        }}
      />
      {textEditing && (
        <TextInput key={textEditing.nodeId} session={session} editing={textEditing} />
      )}
      <CommentLayer session={session} />
    </div>
  );
}
