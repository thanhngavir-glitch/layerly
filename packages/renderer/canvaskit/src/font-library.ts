/** One font file. Browsers may only need a few of them, so each is loaded when a text uses it. */
export type FontSource = { family: string; weight: number; url: string };
export type FontOptions = {
  sources: FontSource[];
  /** Used where a family is unknown or has no glyph, in this order. The first is always loaded. */
  fallbacks: string[];
  /** Only loaded once a text contains characters that no other font has. */
  lastResort?: string;
};

/** The fonts for texts in the document. */
export class FontLibrary {
  readonly provider: any;
  private readonly states = new Map<FontSource, 'loading' | 'loaded' | 'failed'>();
  private readonly files = new Map<FontSource, ArrayBuffer>();
  private isDisposed = false;

  constructor(
    ck: any,
    private readonly options: FontOptions,
    private readonly read: (url: string) => Promise<ArrayBuffer>,
    private readonly onLoaded: () => void,
  ) {
    this.provider = ck.TypefaceFontProvider.Make();
  }

  has(family: string): boolean {
    return this.options.sources.some((source) => source.family === family);
  }

  /** The families to look for glyphs in, starting with the wanted one. */
  chain(family: string): string[] {
    const { fallbacks, lastResort } = this.options;
    const chain = [family, ...fallbacks.filter((each) => each !== family)];
    if (lastResort && this.isLoaded(lastResort, 400)) chain.push(lastResort);
    return chain.filter((each) => this.has(each));
  }

  /** The file that is closest to a weight, the way browsers choose it. */
  source(family: string, weight: number): FontSource | undefined {
    const distance = (source: FontSource) =>
      Math.abs(source.weight - weight) + (source.weight < weight === weight < 500 ? 0 : 0.5);
    return this.options.sources
      .filter((source) => source.family === family)
      .sort((a, b) => distance(a) - distance(b))[0];
  }

  isLoaded(family: string, weight: number): boolean {
    const source = this.source(family, weight);
    return Boolean(source) && this.states.get(source!) === 'loaded';
  }

  /** Resolves when the font can be used, or cannot be loaded. */
  async load(family: string, weight: number): Promise<void> {
    const source = this.source(family, weight);
    if (!source || this.states.has(source)) return this.pending.get(source!);
    const work = this.fetch(source);
    this.pending.set(source, work);
    return work;
  }

  async loadDefault(): Promise<void> {
    const [family] = this.options.fallbacks;
    if (family) await this.load(family, 400);
  }

  loadLastResort(): boolean {
    const { lastResort } = this.options;
    if (!lastResort || this.states.has(this.source(lastResort, 400)!)) return false;
    void this.load(lastResort, 400);
    return true;
  }

  /** The bytes of a font that is loaded, for embedding it in a file. */
  file(family: string, weight: number): ArrayBuffer | undefined {
    const source = this.source(family, weight);
    return source && this.files.get(source);
  }

  dispose(): void {
    this.isDisposed = true;
    this.provider.delete();
  }

  private readonly pending = new Map<FontSource, Promise<void>>();

  private async fetch(source: FontSource): Promise<void> {
    this.states.set(source, 'loading');
    try {
      const bytes = await this.read(source.url);
      if (this.isDisposed) return;
      this.provider.registerFont(bytes, source.family);
      this.files.set(source, bytes);
      this.states.set(source, 'loaded');
      this.onLoaded();
    } catch {
      this.states.set(source, 'failed');
    } finally {
      this.pending.delete(source);
    }
  }
}
