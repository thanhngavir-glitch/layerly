import type { Point } from '@design-studio/geometry';
import { Signal } from './signal.js';

export type PresenceUser = { id: string; name: string };
export type PresenceState = {
  user: PresenceUser;
  pageId: string | null;
  /** In world coordinates, or null while the pointer is not over the canvas. */
  cursor: Point | null;
  selection: string[];
};
export type Peer = PresenceState & { clientId: string; color: number };
export type Person = PresenceUser & { color: number; isSelf: boolean };

export const PEER_COLORS = 7;
const SEND_INTERVAL_MS = 50;
const MAX_SELECTION = 200;

function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1)
    value = Math.imul(value ^ text.charCodeAt(index), 16777619) >>> 0;
  return value;
}

/** Everyone sees the same colour for a person, and people only share one when there are too many. */
export function assignColors(userIds: Iterable<string>): Map<string, number> {
  const colors = new Map<string, number>();
  const taken = new Set<number>();
  for (const id of [...new Set(userIds)].sort()) {
    let color = hash(id) % PEER_COLORS;
    while (taken.size < PEER_COLORS && taken.has(color)) color = (color + 1) % PEER_COLORS;
    taken.add(color);
    colors.set(id, color);
  }
  return colors;
}

function isPoint(value: unknown): value is Point {
  const point = value as Point | null;
  return Number.isFinite(point?.x) && Number.isFinite(point?.y);
}

function decode(data: Uint8Array): PresenceState | undefined {
  try {
    const raw = JSON.parse(new TextDecoder().decode(data)) as Partial<PresenceState>;
    if (typeof raw.user?.id !== 'string' || typeof raw.user.name !== 'string') return undefined;
    return {
      user: { id: raw.user.id, name: raw.user.name },
      pageId: typeof raw.pageId === 'string' ? raw.pageId : null,
      cursor: isPoint(raw.cursor) ? { x: raw.cursor.x, y: raw.cursor.y } : null,
      selection: Array.isArray(raw.selection)
        ? raw.selection.filter((id): id is string => typeof id === 'string')
        : [],
    };
  } catch {
    return undefined;
  }
}

/** Who else is in the file, and what this user shows them. */
export class Presence {
  readonly peers = new Signal<ReadonlyMap<string, Peer>>(new Map());
  readonly people = new Signal<readonly Person[]>([]);
  private self?: PresenceState;
  private send?: (data: Uint8Array) => void;
  private sentAt = -Infinity;
  private timer?: ReturnType<typeof setTimeout>;

  /** Starts telling others about this user. */
  connect(user: PresenceUser, send: (data: Uint8Array) => void): void {
    this.self = { user, pageId: null, cursor: null, selection: [], ...this.self };
    this.self.user = user;
    this.send = send;
    this.assign(this.peers.value);
    this.announce();
  }

  update(change: Partial<Omit<PresenceState, 'user'>>): void {
    if (!this.self) {
      this.self = { user: { id: '', name: '' }, pageId: null, cursor: null, selection: [], ...change };
      return;
    }
    const next = { ...this.self, ...change };
    next.selection = next.selection.slice(0, MAX_SELECTION);
    if (JSON.stringify(next) === JSON.stringify(this.self)) return;
    this.self = next;
    this.schedule();
  }

  /** Sends the current state now, for example because someone just arrived. */
  announce(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.send || !this.self) return;
    this.sentAt = Date.now();
    this.send(new TextEncoder().encode(JSON.stringify(this.self)));
  }

  receive(clientId: string, data: Uint8Array): void {
    const state = decode(data);
    if (state) this.assign(new Map(this.peers.value).set(clientId, { ...state, clientId, color: 0 }));
  }

  leave(clientId: string): void {
    if (!this.peers.value.has(clientId)) return;
    const peers = new Map(this.peers.value);
    peers.delete(clientId);
    this.assign(peers);
  }

  /** Nobody is known while the connection is down. */
  clear(): void {
    if (this.peers.value.size > 0) this.assign(new Map());
  }

  /** The others, without further windows of this user. */
  others(): Peer[] {
    return [...this.peers.value.values()].filter((peer) => peer.user.id !== this.self?.user.id);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.send = undefined;
  }

  private schedule(): void {
    if (this.timer !== undefined || !this.send) return;
    const wait = this.sentAt + SEND_INTERVAL_MS - Date.now();
    if (wait <= 0) this.announce();
    else this.timer = setTimeout(() => this.announce(), wait);
  }

  private assign(peers: Map<string, Peer> | ReadonlyMap<string, Peer>): void {
    const own = this.self?.user.id ? [this.self.user] : [];
    const users = new Map([...own, ...[...peers.values()].map((peer) => peer.user)].map((u) => [u.id, u]));
    const colors = assignColors(users.keys());
    this.peers.publish(
      new Map([...peers].map(([id, peer]) => [id, { ...peer, color: colors.get(peer.user.id)! }])),
    );
    const people = [...users.values()].map((user) => ({
      ...user,
      color: colors.get(user.id)!,
      isSelf: user.id === own[0]?.id,
    }));
    if (JSON.stringify(people) !== JSON.stringify(this.people.value)) this.people.publish(people);
  }
}
