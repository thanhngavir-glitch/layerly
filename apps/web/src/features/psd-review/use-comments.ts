import { useMemo, useRef, useState } from 'react';
import { ApiError, errorMessage } from '../../app/api.js';
import type { CommentText, PersonRef } from '../../app/comments-api.js';
import { mentionedIn } from '../../editor/mentions.js';
import { openFile, type PsdFile } from '../psd-library/library.js';
import { useLiveReload } from '../psd-library/live-updates.js';
import { listVersions, type Version } from '../psd-sync/sync-api.js';
import { reviewsApi, type PicturePlace, type PsdThread } from './reviews-api.js';

type Content = {
  file: PsdFile;
  /** The newest first. */
  versions: Version[];
  threads: PsdThread[];
  people: PersonRef[];
};
export type Failure = { text: string; isGone: boolean };

/** Everything people say about the versions of one file, as it is right now. */
export function useReviews(psdId: string) {
  const [content, setContent] = useState<Content>();
  const [failure, setFailure] = useState<Failure>();
  const api = useMemo(() => reviewsApi(psdId), [psdId]);

  const round = useRef(0);
  const load = () => {
    const mine = (round.current += 1);
    Promise.all([openFile(psdId), listVersions(psdId), api.load()]).then(
      ([file, versions, { threads, people }]) => {
        if (mine !== round.current) return;
        setContent({ file, versions, threads, people });
        setFailure(undefined);
      },
      (error) => {
        if (mine !== round.current) return;
        const isGone = error instanceof ApiError && error.status === 404;
        if (isGone) setContent(undefined);
        setFailure({
          text: isGone ? 'It was deleted, or the link is not complete.' : errorMessage(error),
          isGone,
        });
      },
    );
  };
  useLiveReload(load, psdId, content?.file.projectId);

  /** Shows a change right away. What was asked for before it does not know about it. */
  const change = (update: (threads: PsdThread[]) => PsdThread[]) => {
    round.current += 1;
    setContent((now) => now && { ...now, threads: update(now.threads) });
    load();
  };
  const accept = (thread: PsdThread) => {
    change((threads) =>
      threads.some(({ id }) => id === thread.id)
        ? threads.map((other) => (other.id === thread.id ? thread : other))
        : [...threads, thread],
    );
    return thread;
  };
  const textOf = (body: string): CommentText => ({
    body,
    mentions: mentionedIn(body, content?.people ?? []),
  });
  return {
    content,
    failure,
    load,
    start: async (versionId: string, place: PicturePlace | undefined, body: string) =>
      accept(await api.start(versionId, place, textOf(body))),
    reply: async (threadId: string, body: string) =>
      accept(await api.reply(threadId, textOf(body))),
    edit: async (threadId: string, commentId: string, body: string) =>
      accept(await api.edit(threadId, commentId, textOf(body))),
    resolve: async (threadId: string, resolved: boolean) =>
      accept(await api.resolve(threadId, resolved)),
    remove: async (threadId: string) => {
      await api.remove(threadId);
      change((threads) => threads.filter(({ id }) => id !== threadId));
    },
    /** A thread is gone together with the last comment in it. */
    removeComment: async (threadId: string, commentId: string) => {
      await api.removeOne(threadId, commentId);
      change((threads) =>
        threads
          .map((thread) =>
            thread.id === threadId
              ? { ...thread, comments: thread.comments.filter(({ id }) => id !== commentId) }
              : thread,
          )
          .filter(({ comments }) => comments.length > 0),
      );
    },
  };
}
export type Reviews = ReturnType<typeof useReviews>;
