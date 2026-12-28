type Entry<T> = { value: Promise<T>; users: number; abort: AbortController };
export type Lease<T> = {
  value: Promise<T>;
  /** Whoever leaves last takes it away. */
  release(): void;
};

/** Things that several effects use together, for as long as one of them needs them. */
export class SharedThings<T> {
  private readonly entries = new Map<string, Entry<T>>();

  constructor(private readonly dispose: (value: T) => void) {}

  borrow(key: string, make: (signal: AbortSignal) => Promise<T>): Lease<T> {
    let entry = this.entries.get(key);
    if (!entry) {
      const abort = new AbortController();
      entry = { value: make(abort.signal), users: 0, abort };
      this.entries.set(key, entry);
      // One that failed is made again for the next effect that needs it.
      entry.value.catch(() => this.forget(key, entry!));
    }
    const mine = entry;
    mine.users += 1;
    let isReleased = false;
    const release = () => {
      if (isReleased) return;
      isReleased = true;
      mine.users -= 1;
      if (mine.users > 0) return;
      mine.abort.abort();
      this.forget(key, mine);
      mine.value.then(this.dispose, () => undefined);
    };
    return { value: mine.value, release };
  }

  private forget(key: string, entry: Entry<T>): void {
    if (this.entries.get(key) === entry) this.entries.delete(key);
  }
}
