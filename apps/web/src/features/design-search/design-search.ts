import { Signal, type EditorController } from '@design-studio/editor-engine';
import { DesignIndex, type Hit, type PageHits } from './design-index.js';

export type DesignSearchState = {
  isOpen: boolean;
  query: string;
  /** Missing until the design has been read for the first time. */
  pages?: PageHits[];
  /** The result that Enter goes to, or went to last. */
  active?: string;
};

/** Reading a large file is spread over pieces of this length, so that typing goes on. */
const READING_MS = 12;
/** How long changes are collected before the results follow them. */
const UPDATE_MS = 200;

export const hitsOf = (pages: readonly PageHits[] = []): Hit[] => pages.flatMap(({ hits }) => hits);

/** Finds texts and layers on every page of a design and goes to them. */
export class DesignSearch {
  readonly state = new Signal<DesignSearchState>({ isOpen: false, query: '' });
  /** Grows with every wish to type into the search field, also when it is open already. */
  readonly calls = new Signal(0);
  /** Grows whenever a result is shown, so that the layer list opens its parents again. */
  readonly visits = new Signal(0);
  private index?: DesignIndex;
  private timer?: ReturnType<typeof setTimeout>;
  /** The result that is shown. Enter goes on to the next one from there. */
  private visited?: string;
  /** Its results come first. It stays while results are visited, or their order would change. */
  private firstPage: string | null;
  private page: string | null;
  private isGoing = false;
  private readonly unsubscribe: () => void;

  constructor(private readonly controller: EditorController) {
    this.firstPage = this.page = controller.pageId;
    this.unsubscribe = controller.revision.subscribe(() => this.followPage());
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.unsubscribe();
    this.index?.dispose();
  }

  open(): void {
    this.index ??= new DesignIndex(this.controller.store, () => this.schedule(UPDATE_MS));
    this.firstPage = this.page;
    if (!this.state.value.isOpen) this.change({ isOpen: true });
    this.calls.publish(this.calls.value + 1);
    this.schedule(0);
  }

  close(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.change({ isOpen: false });
  }

  setQuery(query: string): void {
    this.firstPage = this.page;
    this.visited = undefined;
    const pages = this.state.value.pages && this.index!.find(query, this.firstPage);
    this.change({ query, pages, active: hitsOf(pages)[0]?.id });
  }

  /** Chooses the result before or after the active one without going there. */
  move(direction: 1 | -1): void {
    const hits = hitsOf(this.state.value.pages);
    const next = hits[(this.activeAt(hits) + direction + hits.length) % hits.length];
    if (next) this.change({ active: next.id });
  }

  /** Goes to the active result, and from there to the next or the previous one. */
  step(direction: 1 | -1): void {
    // Whoever types quickly does not have to wait until a large design has been read.
    if (!this.state.value.pages && this.index?.refresh()) this.renew();
    const { active } = this.state.value;
    if (direction < 0 || active === this.visited) this.move(direction);
    const next = this.state.value.active;
    if (next !== undefined) this.goTo(next);
  }

  goTo(id: string): void {
    const hit = hitsOf(this.state.value.pages).find((each) => each.id === id);
    if (!hit) return;
    this.visited = id;
    this.change({ active: id });
    const { controller } = this;
    // The instance stands in for a layer inside of it that is not there any more.
    this.isGoing = true;
    const show = (layer: string) => controller.goToLayer(layer, { isReadable: true });
    const isShown = show(id) || Boolean(hit.within && show(hit.within.id));
    this.isGoing = false;
    if (isShown) this.visits.publish(this.visits.value + 1);
  }

  private activeAt(hits: readonly Hit[]): number {
    return hits.findIndex(({ id }) => id === this.state.value.active);
  }

  private schedule(delay: number): void {
    if (this.timer !== undefined || !this.state.value.isOpen) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.index!.refresh(READING_MS)) this.renew();
      else this.schedule(0);
    }, delay);
  }

  /** Looks again in what is known now. The active result stays, or the one in its place takes over. */
  private renew(): void {
    const { query, pages: old } = this.state.value;
    const at = Math.max(0, this.activeAt(hitsOf(old)));
    const pages = this.index!.find(query, this.firstPage);
    const hits = hitsOf(pages);
    const active = (hits[this.activeAt(hits)] ?? hits[Math.min(at, hits.length - 1)])?.id;
    this.change({ pages, active });
  }

  /** Somebody chose another page, not one of the results. */
  private followPage(): void {
    const { pageId } = this.controller;
    if (pageId === this.page) return;
    this.page = pageId;
    if (this.isGoing) return;
    this.firstPage = pageId;
    if (this.state.value.pages) this.renew();
  }

  private change(change: Partial<DesignSearchState>): void {
    this.state.publish({ ...this.state.value, ...change });
  }
}
