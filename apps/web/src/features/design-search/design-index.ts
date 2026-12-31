import {
  joinId,
  type ChangeEvent,
  type DocumentStore,
  type NodeProperties,
  type NodeType,
} from '@design-studio/document';
import { showBreaks } from '@design-studio/psd-design';
import {
  ComponentLibrary,
  InstanceResolver,
  isAny,
  readOverrides,
  variantName,
  type InstanceContent,
  type InstanceLayer,
} from '@design-studio/scene';
import { plainText } from '../../ui/search-key.js';

/** A layer that was found. */
export type Hit = {
  id: string;
  type: NodeType;
  name: string;
  /** The words that it shows. */
  text?: string;
  /** For a text inside of an instance: the instance, and its name. */
  within?: { id: string; name: string };
  /** Whether it, or something around it, is hidden or locked. */
  isHidden: boolean;
  isLocked: boolean;
};
export type PageHits = { id: string; name: string; hits: Hit[] };

type Words = { name: string; text?: string; nameKey: string; textKey?: string };
type Layer = Words & {
  id: string;
  type: NodeType;
  isHidden: boolean;
  isLocked: boolean;
  /** Back to front. */
  children: readonly string[];
  /** For an instance: what it shows. */
  content?: InstanceContent;
};
type InnerText = Words & { path: string; type: NodeType; isHidden: boolean; isLocked: boolean };
type Place = { layer: Layer; isHidden: boolean; isLocked: boolean };
type Page = { id: string; name: string; places: Place[] };

/** What a search looks at. Moving a layer or painting it changes nothing here. */
const KEYS: ReadonlySet<string> = new Set([
  'type',
  'name',
  'characters',
  'visible',
  'locked',
  'psdLayer',
  'propertyReferences',
] satisfies (keyof NodeProperties | 'type')[]);

/**
 * Text to compare, where every kind of space counts as a blank. A line break in the middle of a
 * text is no reason not to find it, also not the kind that only Photoshop has.
 */
export const oneLine = (text: string): string => showBreaks(text).replace(/\s/g, ' ');
export const comparable = (text: string): string => plainText(oneLine(text));

/**
 * Knows the names and the words of all layers, on every page. The scene has only the page that is
 * shown. After a change it reads the changed layers again and nothing else.
 */
export class DesignIndex {
  private readonly layers = new Map<string, Layer>();
  private readonly instances = new Set<string>();
  /** The layers that have to be read. */
  private readonly unread = new Set<string>();
  private readonly library: ComponentLibrary;
  private readonly resolver: InstanceResolver;
  private pages: Page[] = [];
  private stale = true;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly store: DocumentStore,
    onStale: () => void,
  ) {
    this.library = new ComponentLibrary(store);
    this.resolver = new InstanceResolver(this.library);
    this.readAll();
    this.unsubscribe = store.onChange((event) => {
      this.note(event);
      if (this.stale) onStale();
    });
  }

  dispose(): void {
    this.unsubscribe();
    this.library.dispose();
  }

  get isStale(): boolean {
    return this.stale;
  }

  /**
   * Reads what changed. It stops when it has taken longer than `budget` milliseconds, so that a
   * large file does not hold up the window. Returns whether everything has been read.
   */
  refresh(budget = Infinity): boolean {
    if (!this.stale) return true;
    const end = performance.now() + budget;
    this.renewInstances();
    for (const id of this.unread) {
      this.unread.delete(id);
      this.read(id);
      if (performance.now() > end) return false;
    }
    this.arrange();
    this.stale = false;
    return true;
  }

  /** The layers with these words, page by page, in the order of the layer list. */
  find(query: string, firstPage?: string | null): PageHits[] {
    const key = comparable(query).trim();
    if (!key) return [];
    const first = this.pages.filter(({ id }) => id === firstPage);
    const others = this.pages.filter(({ id }) => id !== firstPage);
    return [...first, ...others]
      .map(({ id, name, places }) => ({ id, name, hits: places.flatMap((place) => hitsIn(place, key)) }))
      .filter(({ hits }) => hits.length > 0);
  }

  private readAll(): void {
    this.layers.clear();
    this.instances.clear();
    this.unread.clear();
    for (const id of this.pageIds()) this.unread.add(id);
    this.stale = true;
  }

  private pageIds(): string[] {
    // Next to the pages are the components that were deleted while instances still need them.
    return this.store.getChildren().filter((id) => this.store.typeOf(id) === 'PAGE');
  }

  private note({ key, nodeId, parents = [] }: ChangeEvent): void {
    if (key === 'reset') return this.readAll();
    if (key === '__tree') {
      for (const id of [nodeId, ...parents]) if (id !== null) this.unread.add(id);
      this.stale = true;
      return;
    }
    if (nodeId === '*') return;
    const type = this.layers.get(nodeId)?.type;
    // The entries of a map, such as the changes of an instance, have keys of their own.
    const isAnyKey = type === 'INSTANCE' || type === 'COMPONENT' || type === 'COMPONENT_SET';
    if (!isAnyKey && !KEYS.has(key)) return;
    this.unread.add(nodeId);
    this.stale = true;
  }

  /** Instances show other words after a change to a component, also to one on another page. */
  private renewInstances(): void {
    if (!this.library.stale) return;
    const changed = this.library.refresh();
    this.resolver.forget(changed);
    for (const id of this.instances) {
      const uses = this.layers.get(id)?.content?.uses;
      if (uses && (changed === 'all' || isAny(uses, changed))) this.unread.add(id);
    }
  }

  private read(id: string): void {
    const { store } = this;
    this.instances.delete(id);
    const type = store.typeOf(id);
    if (type === undefined || store.isDeleted(id)) return void this.layers.delete(id);
    const children = store.getChildren(id);
    for (const child of children) if (!this.layers.has(child)) this.unread.add(child);
    const own = type === 'INSTANCE' ? this.readInstance(id) : undefined;
    const get = <Key extends keyof NodeProperties>(key: Key) =>
      store.getProperty<NodeProperties[Key]>(id, key);
    const properties = own?.properties ?? {
      name: get('name') ?? '',
      characters: type === 'TEXT' ? (get('characters') ?? '') : '',
      psdLayer: get('psdLayer'),
    };
    this.layers.set(id, {
      id,
      type,
      ...wordsOf(properties),
      isHidden: get('visible') === false,
      isLocked: get('locked') === true,
      children,
      ...(own ? { content: own.content } : {}),
    });
  }

  private readInstance(id: string) {
    const properties = this.store.getNode(id, false)?.properties;
    if (!properties?.componentRef) return undefined;
    this.instances.add(id);
    const within = this.library.componentOf(id);
    const overrides = readOverrides(properties.overrides);
    return this.resolver.resolve({ properties, overrides, ...(within ? { within } : {}) });
  }

  /** Puts the layers of every page in the order of the layer list, which starts in front. */
  private arrange(): void {
    const reached = new Set<string>();
    this.pages = this.pageIds().map((page) => {
      const places: Place[] = [];
      const visit = (id: string, around: { isHidden: boolean; isLocked: boolean }, setId?: string) => {
        const layer = this.layers.get(id);
        if (!layer) return;
        reached.add(id);
        if (setId && layer.type === 'COMPONENT') {
          layer.name = variantName(this.library, setId, id);
          layer.nameKey = comparable(layer.name);
        }
        const isHidden = around.isHidden || layer.isHidden;
        const isLocked = around.isLocked || layer.isLocked;
        if (id !== page) places.push({ layer, isHidden, isLocked });
        const { children } = layer;
        const set = layer.type === 'COMPONENT_SET' ? id : undefined;
        for (let index = children.length - 1; index >= 0; index -= 1)
          visit(children[index]!, { isHidden, isLocked }, set);
      };
      visit(page, { isHidden: false, isLocked: false });
      return { id: page, name: this.layers.get(page)?.name ?? 'Page', places };
    });
    for (const id of this.layers.keys())
      if (!reached.has(id)) {
        this.layers.delete(id);
        this.instances.delete(id);
      }
  }
}

function hitsIn({ layer, isHidden, isLocked }: Place, key: string): Hit[] {
  const { id, type, name, text, content } = layer;
  const isHit = layer.nameKey.includes(key) || layer.textKey?.includes(key);
  const hits: Hit[] = isHit ? [{ id, type, name, text, isHidden, isLocked }] : [];
  if (!content) return hits;
  for (const inner of textsIn(content))
    // Names come from the component and are found there, once.
    if (inner.textKey!.includes(key))
      hits.push({
        id: joinId(id, inner.path),
        type: inner.type,
        name: inner.name,
        text: inner.text,
        within: { id, name },
        isHidden: isHidden || inner.isHidden,
        isLocked: isLocked || inner.isLocked,
      });
  return hits;
}

/** Instances without changes share their content, and so the texts in it. */
const texts = new WeakMap<InstanceContent, InnerText[]>();

function textsIn(content: InstanceContent): InnerText[] {
  const known = texts.get(content);
  if (known) return known;
  const result: InnerText[] = [];
  const visit = ({ path, type, properties, derived, children }: InstanceLayer) => {
    const words = path ? wordsOf(properties) : undefined;
    if (words?.text !== undefined)
      result.push({ path, type, ...words, isHidden: !derived.visible, isLocked: derived.locked });
    for (let index = children.length - 1; index >= 0; index -= 1) visit(children[index]!);
  };
  visit(content.root);
  texts.set(content, result);
  return result;
}

/** A layer of a PSD is a picture in the design, and knows which words can be read in it. */
function wordsOf({
  name,
  characters,
  psdLayer,
}: Pick<NodeProperties, 'name' | 'characters' | 'psdLayer'>): Words {
  const text = characters || Object.values(psdLayer?.texts ?? {}).join('\n');
  return { name, nameKey: comparable(name), ...(text ? { text, textKey: comparable(text) } : {}) };
}
