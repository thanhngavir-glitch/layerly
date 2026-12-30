import { DocumentStore } from '@design-studio/document';
import { EditorController } from '@design-studio/editor-engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommentThread } from '../app/comments-api.js';
import { useAppStore, type User } from '../app/store.js';
import { openFirst } from './CommentMessage.js';
import { Comments } from './comments.js';

const user: User = {
  ...{ id: 'me', email: '', name: 'Me', role: 'dev' },
  capabilities: {
    ...{ manageAccounts: false, startComments: true, writeLibrary: false, review: false },
    ...{ deleteAnyComment: false, editAnyComment: false, pickVersions: false },
  },
};
let controller: EditorController;
let comments: Comments;

function thread(id: string, change: Partial<CommentThread> = {}): CommentThread {
  return {
    id,
    pageId: controller.pageId!,
    x: 5,
    y: 6,
    nodeId: null,
    nodeX: null,
    nodeY: null,
    revision: 1,
    resolved: false,
    createdAt: `2026-01-0${id}T00:00:00Z`,
    comments: [
      { id: `${id}-1`, author: { id: 'other', name: 'Other' }, body: 'Hi', mentions: [], createdAt: '', editedAt: null },
    ],
    ...change,
  };
}
const ids = () => comments.threads.value.map(({ id }) => id);

beforeEach(() => {
  useAppStore.getState().setUser(user);
  const store = new DocumentStore();
  store.createNode('PAGE');
  store.doc.commit();
  controller = new EditorController(store);
  controller.resizeView({ width: 800, height: 600 });
  comments = new Comments('file', user, controller);
});

afterEach(() => {
  comments.dispose();
  controller.dispose();
});

describe('comments in the editor', () => {
  it('keeps the newest version of a thread, whatever order the changes arrive in', () => {
    comments.accept(thread('1', { revision: 3 }));
    comments.accept(thread('2'));
    comments.accept(thread('1', { revision: 2, resolved: true }));
    expect(ids()).toEqual(['2', '1']);
    expect(comments.thread('1')).toMatchObject({ revision: 3, resolved: false });
    comments.receive('comment_thread_deleted', { threadId: '1' });
    comments.receive('comment_thread', { thread: thread('1', { revision: 4 }) });
    expect(ids()).toEqual(['2']);
  });

  it('asks again who can be mentioned when the owner changes who can open the file', async () => {
    const [me, other] = [{ id: 'me', name: 'Me' }, { id: 'other', name: 'Other' }];
    const load = vi.spyOn(comments.api, 'load').mockResolvedValue({ threads: [], people: [me] });
    await comments.load();
    expect(comments.people.value).toEqual([me]);
    load.mockResolvedValue({ threads: [], people: [me, other] });
    comments.receive('access_changed', undefined);
    await vi.waitFor(() => expect(comments.people.value).toEqual([me, other]));
  });

  it('pins a comment to the layer under the pointer and follows it', () => {
    const { commands } = controller;
    controller.setTool('rectangle');
    controller.pointerDown({ x: 200, y: 100 });
    controller.pointerMove({ x: 300, y: 200 });
    controller.pointerUp({ x: 300, y: 200 });
    const [id] = controller.selection.value.nodeIds as [string];
    const { x, y } = controller.scene.getNode(id)!.bounds;
    controller.setTool('comment');
    const at = { x: x + 10, y: y + 20 };
    const screen = controller.camera.worldToScreen(at);
    controller.pointerDown(screen);
    controller.pointerUp(screen);
    const { opened } = comments;
    expect(opened.value).toMatchObject({ place: { nodeId: id, nodeX: 10, nodeY: 20 } });
    const pinned = thread('1', { nodeId: id, nodeX: 10, nodeY: 20 });
    comments.accept(pinned);
    commands.move([id], 40, 5);
    controller.refresh();
    expect(comments.positionOf(pinned)).toEqual({ x: at.x + 40, y: at.y + 5 });
    commands.undo();
    controller.refresh();
    expect(comments.positionOf(pinned)).toEqual(at);
    expect(ids()).toEqual(['1']);
  });

  it('knows when the layer of a pin is gone or on another page', () => {
    const { store } = controller;
    const page = store.createNode('PAGE');
    const id = store.createNode('RECTANGLE', page, { bounds: { width: 10, height: 10 } });
    store.doc.commit();
    controller.refresh();
    const pinned = thread('1', { nodeId: id, nodeX: 1, nodeY: 1 });
    expect(comments.positionOf(pinned)).toBeUndefined();
    expect(comments.isLayerDeleted(pinned)).toBe(false);
    store.deleteNode(id);
    store.doc.commit();
    controller.refresh();
    expect(comments.isLayerDeleted(pinned)).toBe(true);
    expect(comments.positionOf(pinned)).toEqual({ x: 5, y: 6 });
  });

  it('lists threads by whether they are resolved and who takes part', () => {
    const open = thread('1');
    const done = thread('2', { resolved: true });
    expect([open, done].map((item) => comments.isListed(item))).toEqual([true, true]);
    comments.filter.publish({ state: 'open', onlyOwn: false });
    expect([open, done].map((item) => comments.isListed(item))).toEqual([true, false]);
    comments.filter.publish({ state: 'resolved', onlyOwn: false });
    expect([open, done].map((item) => comments.isListed(item))).toEqual([false, true]);
    comments.filter.publish({ state: 'all', onlyOwn: true });
    expect([open, done].map((item) => comments.isListed(item))).toEqual([false, false]);
  });

  it('puts what is resolved after the rest, and back where it was when it is opened again', () => {
    for (const id of ['1', '2', '3']) comments.accept(thread(id));
    const listed = () => openFirst(comments.threads.value).map(({ id }) => id);
    expect(listed()).toEqual(['3', '2', '1']);
    comments.show('3');
    comments.accept(thread('3', { revision: 2, resolved: true }));
    expect(listed()).toEqual(['2', '1', '3']);
    // Whoever is reading it goes on.
    expect(comments.opened.value).toEqual({ threadId: '3' });
    comments.accept(thread('3', { revision: 3 }));
    expect(listed()).toEqual(['3', '2', '1']);
  });

  it('starts nothing for people who may only answer, from the moment their role changes', () => {
    const click = () => {
      controller.pointerDown({ x: 300, y: 300 });
      controller.pointerUp({ x: 300, y: 300 });
    };
    comments.accept(thread('1'));
    controller.setTool('comment');
    const capabilities = { ...user.capabilities, startComments: false };
    useAppStore.getState().setUser({ ...user, role: 'art', capabilities });
    click();
    expect(comments.opened.value).toBeUndefined();
    comments.show('1');
    expect(comments.opened.value).toEqual({ threadId: '1' });
    click();
    expect(comments.opened.value).toBeUndefined();
    useAppStore.getState().setUser(user);
    click();
    expect(comments.opened.value).toHaveProperty('place');
  });

  it('puts an open thread away before a new one is started, and when the tool changes', () => {
    comments.accept(thread('1'));
    comments.show('1');
    expect(controller.tool.value).toBe('comment');
    controller.pointerDown({ x: 300, y: 300 });
    controller.pointerUp({ x: 300, y: 300 });
    expect(comments.opened.value).toBeUndefined();
    controller.pointerDown({ x: 300, y: 300 });
    controller.pointerUp({ x: 300, y: 300 });
    expect(comments.opened.value).toHaveProperty('place');
    controller.escape();
    expect(comments.opened.value).toBeUndefined();
    expect(controller.tool.value).toBe('move');
  });
});
