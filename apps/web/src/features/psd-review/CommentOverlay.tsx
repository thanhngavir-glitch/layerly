import { Camera, type WheelInput } from '@design-studio/editor-engine';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { CommentPin } from '../../editor/CommentPin.js';
import { VIEW_MARGIN } from '../../editor/comments.js';
import { pinAnchor, ThreadWindow } from '../../editor/ThreadWindow.js';
import { listenToWheel } from '../../ui/canvas-wheel.js';
import { Icon } from '../../ui/Icon.js';
import { useSignal } from '../../ui/use-signal.js';
import { viewerPath } from '../psd-library/library.js';
import type { PicturePlace } from './reviews-api.js';
import { noteOf, type ShownThread, type Size } from './shown-threads.js';
import type { Comments, Draft } from './use-comments.js';

/** A picture on the page that comments have a place in. */
export type Picture = {
  camera: Camera;
  size: Size;
  /** When more happens on a page than that the camera moves. */
  onWheel?: (input: WheelInput) => void;
};
const NO_PICTURE = new Camera();
/** How far a window without a pin stays away from the panel next to the picture. */
const MARGIN = 16;

const aboutDraft = ({ version, place }: Draft) =>
  `${place ? 'Pinned to the picture of' : 'About all of'} version ${version.number}`;

/**
 * The pins above a picture, and the window of what is open. It covers the picture and lets
 * everything through except what is on a pin. Comments without a pin only have the window.
 */
export function CommentOverlay({
  comments,
  shown,
  picture,
  hidesPins = false,
  onFocus,
}: {
  comments: Comments;
  shown: readonly ShownThread[];
  /** Missing until there is one. */
  picture?: Picture;
  /** All but the one that is open. */
  hidesPins?: boolean;
  /** Where the keys go when the window is closed. */
  onFocus?: () => void;
}) {
  const { opened, openId, thread, draft, filter, content } = comments;
  const root = useRef<HTMLDivElement>(null);
  const camera = picture?.camera ?? NO_PICTURE;
  useSignal(camera);
  useLayoutEffect(() => {
    document.body.classList.add('show-comments');
    return () => document.body.classList.remove('show-comments');
  }, []);

  const wheel = useRef(picture?.onWheel);
  wheel.current = picture?.onWheel;
  useEffect(
    () =>
      listenToWheel(root.current!, camera, (input) =>
        wheel.current ? wheel.current(input) : camera.wheel(input),
      ),
    [camera],
  );

  const isListed = ({ resolved }: { resolved: boolean }) =>
    filter === 'all' || resolved === (filter === 'resolved');
  const placed = shown.filter(
    ({ thread: each, pin }) => pin && (each.id === openId || (!hidesPins && isListed(each))),
  );
  const current = shown.find((each) => each.thread.id === openId);
  const place = draft?.place ?? current?.pin;
  const worldOf = ({ x, y }: PicturePlace) => ({
    x: x * picture!.size.width,
    y: y * picture!.size.height,
  });
  const styleOf = (at: PicturePlace) => {
    const { x, y } = camera.worldToScreen(worldOf(at));
    return { left: x, top: y };
  };
  const reveals = opened !== undefined && 'threadId' in opened && opened.bringsIntoView;
  const hasPlace = picture !== undefined && place !== undefined;
  useEffect(() => {
    if (!reveals || !hasPlace) return;
    const { clientWidth: width, clientHeight: height } = root.current!;
    camera.reveal(worldOf(place), { width, height }, VIEW_MARGIN);
  }, [opened, hasPlace]);

  const anchor = () => {
    if (hasPlace) return pinAnchor(root.current!, styleOf(place));
    const { right, top, bottom } = root.current!.getBoundingClientRect();
    return { left: right - MARGIN, right: right - MARGIN, top: top + MARGIN, bottom };
  };
  return (
    <>
      <div ref={root} className="overlay" role="group" aria-label="Comment pins">
        {picture &&
          placed.map(({ thread: each, pin, other }) => (
            <CommentPin
              key={each.id}
              thread={each}
              style={styleOf(pin!)}
              isOpen={each.id === openId}
              mark={other === undefined ? undefined : `Version ${other}`}
              onClick={() =>
                each.id === openId ? comments.close() : comments.open({ threadId: each.id })
              }
            />
          ))}
        {picture && draft?.place && (
          <span className="pin is-new is-active" style={styleOf(draft.place)}>
            <Icon name="message-circle" />
          </span>
        )}
      </div>
      {(thread || draft) && (
        <ThreadWindow
          // A click at another place goes on with the same text.
          key={openId ?? 'new'}
          thread={thread}
          note={(draft ? aboutDraft(draft) : current && noteOf(current)) || undefined}
          anchor={anchor}
          placement={hasPlace ? 'right-start' : 'left-start'}
          people={content!.people}
          drafts={comments.drafts}
          draftKey={openId ?? `new ${comments.psdId}`}
          path={openId && viewerPath(comments.psdId, openId)}
          actions={comments}
          onSend={comments.send}
          onClose={() => {
            comments.close();
            onFocus?.();
          }}
        />
      )}
    </>
  );
}
