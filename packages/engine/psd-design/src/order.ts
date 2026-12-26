/**
 * The items that can stay where they are when a list gets another order, so that as few as
 * possible have to move. `places` are where they were before, `weights` how much they should stay.
 */
export function stayingItems(places: readonly number[], weights: readonly number[]): Set<number> {
  const best: { weight: number; before: number }[] = [];
  let last = -1;
  places.forEach((place, index) => {
    let before = -1;
    for (let other = 0; other < index; other += 1)
      if (places[other]! < place && (before < 0 || best[other]!.weight > best[before]!.weight))
        before = other;
    best.push({ weight: weights[index]! + (before < 0 ? 0 : best[before]!.weight), before });
    if (last < 0 || best[index]!.weight > best[last]!.weight) last = index;
  });
  const staying = new Set<number>();
  for (let index = last; index >= 0; index = best[index]!.before) staying.add(index);
  return staying;
}

/** Names a layer by its number, or one that does not have a number yet by a name of its own. */
export type Ref = number | string;

/** The layers of a PSD while they are put into another order, as the writer will do it. */
export class LayerLists {
  private readonly lists = new Map<Ref | null, Ref[]>();
  private readonly clipped: Set<Ref>;

  constructor(siblings: readonly { parent: number | null; ids: number[]; clipped: number[] }[]) {
    for (const { parent, ids } of siblings) this.lists.set(parent, [...ids]);
    this.clipped = new Set(siblings.flatMap((each) => each.clipped));
  }

  in(parent: Ref | null): Ref[] {
    let list = this.lists.get(parent);
    if (!list) this.lists.set(parent, (list = []));
    return list;
  }

  isClipped(ref: Ref): boolean {
    return this.clipped.has(ref);
  }

  /** The highest of these layers, or of those that are cut to it. */
  topOf(parent: Ref | null, refs: readonly Ref[]): Ref | null {
    const list = this.in(parent);
    let at = Math.max(...refs.map((ref) => list.indexOf(ref)));
    while (at >= 0 && at + 1 < list.length && this.clipped.has(list[at + 1]!)) at += 1;
    return list[at] ?? null;
  }

  insert(parent: Ref | null, above: Ref | null, refs: readonly Ref[], isClipped = false): void {
    const list = this.in(parent);
    list.splice(above === null ? 0 : list.indexOf(above) + 1, 0, ...refs);
    if (isClipped) for (const ref of refs) this.clipped.add(ref);
  }

  /** Takes a layer out, with those that are cut to it, and returns them. */
  take(ref: Ref): Ref[] {
    for (const list of this.lists.values()) {
      const at = list.indexOf(ref);
      if (at < 0) continue;
      let end = at + 1;
      if (this.clipped.has(ref)) this.clipped.delete(ref);
      else while (end < list.length && this.clipped.has(list[end]!)) end += 1;
      return list.splice(at, end - at);
    }
    return [];
  }

  /** Whether all of the first layers are below all of the others. */
  isBelow(parent: Ref | null, lower: readonly Ref[], upper: readonly Ref[]): boolean {
    const list = this.in(parent);
    const at = (refs: readonly Ref[]) => refs.map((ref) => list.indexOf(ref));
    return Math.max(...at(lower)) < Math.min(...at(upper));
  }
}
