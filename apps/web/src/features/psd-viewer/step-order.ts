let count = 0;
/** Numbers the steps of a person, whatever they are about. */
export const nextStep = (): number => (count += 1);

/** Something that keeps what was done, so that it can be taken back. */
export interface Undoable {
  /** The number of the step that comes next. Undefined when there is none. */
  readonly undoAt: number | undefined;
  readonly redoAt: number | undefined;
  undo(): void;
  redo(): void;
  /** What was taken back is gone once something else is done. */
  dropRedos(): void;
  /** Called with every new step. */
  onStep?: () => void;
}

/** Takes steps back in the order in which they were done, although they are kept in two places. */
export class StepOrder {
  constructor(private readonly parts: readonly Undoable[]) {
    for (const part of parts)
      part.onStep = () => parts.forEach((other) => other !== part && other.dropRedos());
  }

  undo(): void {
    this.last('undoAt', (a, b) => a > b)?.undo();
  }

  redo(): void {
    this.last('redoAt', (a, b) => a < b)?.redo();
  }

  get canUndo(): boolean {
    return this.last('undoAt', (a, b) => a > b) !== undefined;
  }

  get canRedo(): boolean {
    return this.last('redoAt', (a, b) => a < b) !== undefined;
  }

  private last(
    key: 'undoAt' | 'redoAt',
    isNext: (a: number, b: number) => boolean,
  ): Undoable | undefined {
    return this.parts.reduce<Undoable | undefined>((best, part) => {
      if (part[key] === undefined) return best;
      return best && !isNext(part[key], best[key]!) ? best : part;
    }, undefined);
  }
}
