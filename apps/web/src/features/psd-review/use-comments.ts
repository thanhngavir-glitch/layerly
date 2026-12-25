import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import type { CommentText, PersonRef } from '../../app/comments-api.js';
import {
  loadPsdCommentNotices,
  markPsdCommentsRead,
  psdCommentNotices,
} from '../../app/notifications.js';
import { may, NO_NEW_COMMENTS } from '../../app/roles.js';
import type { CommentFilter } from '../../editor/comments.js';
import { mentionedIn } from '../../editor/mentions.js';
import { showToast } from '../../ui/Toast.js';
import { useSignal } from '../../ui/use-signal.js';
import { useLiveReload } from '../psd-library/live-updates.js';
import {
  reviewsApi,
  type DiscussedVersion,
  type PicturePlace,
  type PsdThread,
} from './reviews-api.js';

type Content = {
  /** The newest first. */
  versions: DiscussedVersion[];
  threads: PsdThread[];
  people: PersonRef[];
};
/** A thread that starts with the next text, and belongs to the version the person looks at. */
export type Draft = { version: DiscussedVersion; place?: PicturePlace };
export type Opened = { threadId: string; bringsIntoView?: boolean } | { draft: Draft };

/** What people are writing, kept while they look at something else. */
const drafts = new Map<string, string>();

/** What people say about one file, as it is right now, and which thread is open on the page. */
export function useComments(psdId: string, folderId?: string) {
  const [content, setContent] = useState<Content>();
  const [failure, setFailure] = useState<string>();
  const [opened, setOpened] = useState<Opened>();
  const [filter, setFilter] = useState<CommentFilter['state']>('all');
  const api = useMemo(() => reviewsApi(psdId), [psdId]);

  const round = useRef(0);
  const load = () => {
    const mine = (round.current += 1);
    void loadPsdCommentNotices().catch(() => undefined);
    api.load().then(
      (next) => {
        if (mine !== round.current) return;
        setContent(next);
        setFailure(undefined);
      },
      (error) => mine === round.current && setFailure(errorMessage(error)),
    );
  };
  useLiveReload(load, psdId, folderId);

  const openId = opened && 'threadId' in opened ? opened.threadId : undefined;
  const thread = content?.threads.find(({ id }) => id === openId);
  const isGone = content !== undefined && openId !== undefined && !thread;
  useEffect(() => {
    if (!isGone) return;
    setOpened(undefined);
    showToast('This comment is not there any more.');
  }, [isGone]);

  const notices = useSignal(psdCommentNotices);
  const isUnread = ({ id }: PsdThread) =>
    notices.some((notice) => notice.threadId === id && !notice.read);
  const isNews = thread !== undefined && isUnread(thread);
  useEffect(() => {
    if (isNews) void markPsdCommentsRead(openId).catch(() => undefined);
  }, [isNews, openId]);

  /** Shows a change right away. What was asked for before it does not know about it. */
  const change = (update: (threads: PsdThread[]) => PsdThread[]) => {
    round.current += 1;
    setContent((now) => now && { ...now, threads: update(now.threads) });
    load();
  };
  const accept = (changed: PsdThread) =>
    change((threads) =>
      threads.some(({ id }) => id === changed.id)
        ? threads.map((other) => (other.id === changed.id ? changed : other))
        : [...threads, changed],
    );
  const forget = (threadId: string) => {
    drafts.delete(threadId);
    setOpened((now) => (now && 'threadId' in now && now.threadId === threadId ? undefined : now));
    change((threads) => threads.filter(({ id }) => id !== threadId));
  };
  const textOf = (body: string): CommentText => ({
    body,
    mentions: mentionedIn(body, content?.people ?? []),
  });
  const close = () => setOpened(undefined);
  /** Starts a comment on this version, about a place or about all of it. */
  const write = (version: DiscussedVersion | undefined, place?: PicturePlace) => {
    if (!may('startComments')) return showToast(NO_NEW_COMMENTS);
    // Without the version nobody could say later what the comment was about.
    if (!version) return showToast('The comments are still loading. Try again in a moment.');
    setOpened({ draft: { version, place } });
  };
  return {
    psdId,
    content,
    failure,
    load,
    drafts,
    filter,
    setFilter,
    isUnread,
    opened,
    openId,
    thread,
    draft: opened && 'draft' in opened ? opened.draft : undefined,
    open: setOpened,
    close,
    write,
    /** A click on the picture, or next to it. It puts away an open thread first. */
    placeAt: (version: DiscussedVersion | undefined, place?: PicturePlace) =>
      openId || !place ? close() : write(version, place),
    send: async (body: string) => {
      if (!opened) return;
      if ('threadId' in opened) return accept(await api.reply(opened.threadId, textOf(body)));
      const { version, place } = opened.draft;
      const started = await api.start(version.id, place, textOf(body));
      accept(started);
      // The person may have gone on to something else in the meantime.
      setOpened((now) => (now === opened ? { threadId: started.id } : now));
    },
    edit: async (threadId: string, commentId: string, body: string) =>
      accept(await api.edit(threadId, commentId, textOf(body))),
    resolve: async (threadId: string, resolved: boolean) =>
      accept(await api.resolve(threadId, resolved)),
    removeThread: async (threadId: string) => {
      await api.remove(threadId);
      forget(threadId);
    },
    /** A thread is gone together with the last comment in it. */
    removeComment: async (threadId: string, commentId: string) => {
      await api.removeOne(threadId, commentId);
      const isIn = ({ id }: { id: string }) => id === commentId;
      const comments = content?.threads.find(({ id }) => id === threadId)?.comments ?? [];
      if (comments.every(isIn)) return forget(threadId);
      change((threads) =>
        threads.map((each) =>
          each.id === threadId
            ? { ...each, comments: each.comments.filter((comment) => !isIn(comment)) }
            : each,
        ),
      );
    },
  };
}
export type Comments = ReturnType<typeof useComments>;
