import type { RenderNode } from '@design-studio/renderer-api';
import type { CutOut } from '@design-studio/scene';
import { useEffect, useRef, useState } from 'react';
import type { EditorSession } from '../../editor/session.js';
import { Icon } from '../../ui/Icon.js';

/** Twice the size on the screen, so that it is sharp there. */
const SIZE = { width: 240, height: 180 };
const CHANGE_DELAY_MS = 250;

/** A component that did not change keeps its nodes, and so its picture. */
const drawn = new WeakMap<readonly RenderNode[], Promise<Blob>>();
let queue: Promise<unknown> = Promise.resolve();

function draw({ renderer }: EditorSession, { nodes, area }: CutOut): Promise<Blob> | undefined {
  const known = drawn.get(nodes);
  if (known || !renderer) return known;
  const scale = Math.min(2, SIZE.width / area.width, SIZE.height / area.height);
  const work = async () => {
    const { missingPictures } = await renderer.prepare(nodes);
    // It may arrive later, and then the picture has to be made again.
    if (missingPictures) drawn.delete(nodes);
    const png = renderer.drawImage({ nodes, area, scale, opaque: false });
    return new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' });
  };
  // One at a time, and with room for the page to react in between.
  const picture = queue.then(() => new Promise((resolve) => setTimeout(resolve))).then(work);
  queue = picture.catch(() => drawn.delete(nodes));
  drawn.set(nodes, picture);
  return picture;
}

/** What a component looks like. It is only drawn when somebody can see it. */
export function ComponentPicture({
  session,
  component,
}: {
  session: EditorSession;
  component: string;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const [isSeen, setSeen] = useState(false);
  const [url, setUrl] = useState<string>();
  const { renderer, controller } = session;
  const cutOut = controller.scene.componentCutOut(component);

  useEffect(() => {
    const observer = new IntersectionObserver((entries) => setSeen(entries.at(-1)!.isIntersecting));
    observer.observe(element.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!isSeen || !cutOut) return;
    let isActive = true;
    const show = () =>
      void draw(session, cutOut)?.then(
        (blob) => isActive && setUrl(URL.createObjectURL(blob)),
        () => undefined,
      );
    // While somebody drags a colour, the component changes with every frame.
    const timer = setTimeout(show, url ? CHANGE_DELAY_MS : 0);
    return () => {
      isActive = false;
      clearTimeout(timer);
    };
  }, [isSeen, cutOut?.nodes, renderer]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  return (
    <span ref={element} className="asset__thumb">
      {url && cutOut ? <img src={url} alt="" draggable={false} /> : <Icon name="component" />}
    </span>
  );
}
