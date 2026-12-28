import type { EffectKind, EffectLook } from '@design-studio/effects';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { uploadBlob } from '../../app/blobs.js';
import { Dialog } from '../../ui/Dialog.js';
import { Icon } from '../../ui/Icon.js';
import { NumberField } from '../../ui/NumberField.js';
import { counted, formatBytes } from '../psd-library/library.js';
import { EFFECT_FILES } from './effects-api.js';
import type { Point } from './geometry.js';
import type { PageEffects } from './page-effects.js';
import { checkDraft, planDrop, type DroppedFile, type EffectDraft } from './plan-drop.js';

const AT_ONCE = 4;
const KIND_NAMES: Record<EffectKind, string> = {
  picture: 'Animated picture',
  sequence: 'Sequence',
  spine: 'Spine',
  file: 'File with a preview',
};
type Entry = EffectDraft & {
  key: number;
  fps: number;
  /** How a skeleton looks at first. */
  look?: Partial<EffectLook>;
  isAdded?: boolean;
};

/** Opens a skeleton, so that one that cannot be played is not added. */
async function withFirstLook(draft: EffectDraft): Promise<EffectDraft & Pick<Entry, 'look'>> {
  if (draft.kind !== 'spine' || draft.problem) return draft;
  try {
    const { firstLook } = await import('./spine/spine-media.js');
    return { ...draft, look: await firstLook(draft.files) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : '';
    return { ...draft, problem: `This skeleton cannot be read. ${reason}`.trim() };
  }
}

const describe = ({ kind, files, facts }: EffectDraft): string => {
  const bytes = files.reduce((sum, { file }) => sum + file.size, 0);
  const parts = [KIND_NAMES[kind]];
  if (facts?.spine) parts[0] = `Spine ${facts.spine}`;
  if (facts && facts.box.width > 0)
    parts.push(`${Math.round(facts.box.width)} × ${Math.round(facts.box.height)}`);
  if (facts?.frames) parts.push(counted(facts.frames, 'frame'));
  return [...parts, formatBytes(bytes)].join(' · ');
};

/** Shows which effects are in the files that were dropped or picked, and adds them. */
export function AddEffectsDialog({
  page,
  dropped,
  at,
  onClose,
  onAdded,
}: {
  page: PageEffects;
  dropped: readonly DroppedFile[];
  /** Where their middle goes, in the document. */
  at: Point;
  onClose: () => void;
  onAdded: (count: number) => void;
}) {
  const [entries, setEntries] = useState<Entry[]>();
  const [progress, setProgress] = useState<number>();
  const abort = useRef(new AbortController());
  const preview = useRef<{ input: HTMLInputElement | null; key?: number }>({ input: null });
  useEffect(() => {
    let isOpen = true;
    void planDrop(dropped)
      .then((drafts) => Promise.all(drafts.map(withFirstLook)))
      .then(
        (drafts) => isOpen && setEntries(drafts.map((draft, key) => ({ ...draft, key, fps: 24 }))),
      );
    return () => {
      isOpen = false;
    };
  }, [dropped]);
  useEffect(() => {
    const own = new AbortController();
    abort.current = own;
    return () => own.abort();
  }, []);

  const update = (key: number, change: Partial<Entry>) =>
    setEntries((all) => all?.map((entry) => (entry.key === key ? { ...entry, ...change } : entry)));
  const ready = (entries ?? []).filter(({ problem, isAdded }) => !problem && !isAdded);

  const addOne = async (entry: Entry, onBytes: (bytes: number) => void) => {
    const { signal } = abort.current;
    const waiting = [...entry.files];
    const hashes = new Map<File, string>();
    const work = async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const { file } = next;
        const { hash } = await uploadBlob(file, { path: EFFECT_FILES, signal });
        hashes.set(file, hash);
        onBytes(file.size);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    const { kind, name, facts, fps, look: first } = entry;
    const { box } = facts!;
    // The middle of what is seen, wherever the pivot is.
    const place = {
      x: Math.round(at.x - box.x - box.width / 2),
      y: Math.round(at.y - box.y - box.height / 2),
    };
    const files = entry.files.map(({ role, name: title, file }) => ({
      ...{ role, name: title, hash: hashes.get(file)! },
    }));
    const look = { ...place, ...first, ...(kind === 'sequence' && { fps }) };
    return page.store.add({ kind, name: name.slice(0, 200), look, files });
  };
  const add = async () => {
    const total = ready.reduce(
      (sum, { files }) => sum + files.reduce((all, { file }) => all + file.size, 0),
      0,
    );
    let sent = 0;
    let count = 0;
    // What could not be added stays in front of the person, with the reason.
    let isComplete = entries!.every(({ problem }) => !problem);
    setProgress(0);
    for (const entry of ready)
      try {
        const added = await addOne(entry, (bytes) => setProgress((sent += bytes) / total));
        page.select(added.id);
        update(entry.key, { isAdded: true });
        count += 1;
      } catch (error) {
        if (abort.current.signal.aborted) return;
        isComplete = false;
        update(entry.key, { problem: errorMessage(error) });
      }
    setProgress(undefined);
    if (count > 0) onAdded(count);
    if (isComplete) onClose();
  };
  const addPreview = async (key: number, file: File) => {
    const entry = entries!.find((one) => one.key === key)!;
    const files = entry.files.filter(({ role }) => role !== 'picture');
    const draft = await checkDraft({
      ...entry,
      files: [...files, { role: 'picture', name: file.name, file }],
    });
    update(key, { problem: undefined, ...draft });
  };

  const isBusy = progress !== undefined;
  return (
    <Dialog
      title="Add effects"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
            {entries?.some(({ isAdded }) => isAdded) ? 'Close' : 'Cancel'}
          </button>
          <button
            className="btn btn--primary btn--md"
            type="button"
            disabled={isBusy || ready.length === 0}
            onClick={() => void add()}
          >
            {isBusy ? 'Adding…' : `Add ${counted(ready.length, 'effect')}`}
          </button>
        </>
      }
    >
      {!entries && <p role="status">Looking at the files…</p>}
      {entries?.length === 0 && <p role="alert">There is no effect in these files.</p>}
      <ul className="effect-drafts">
        {entries?.map((entry) => (
          <li key={entry.key} aria-label={entry.name}>
            <div>
              <b>{entry.name}</b>
              <small>{entry.isAdded ? 'Added' : describe(entry)}</small>
            </div>
            {entry.kind === 'sequence' && !entry.problem && !entry.isAdded && (
              <NumberField
                label="Frames per second"
                lead={<Icon name="film" />}
                value={entry.fps}
                suffix=" fps"
                min={1}
                max={120}
                disabled={isBusy}
                onCommit={(fps) => update(entry.key, { fps })}
              />
            )}
            {entry.kind === 'file' && !entry.isAdded && (
              <button
                className="btn btn--secondary"
                type="button"
                disabled={isBusy}
                onClick={() => {
                  preview.current.key = entry.key;
                  preview.current.input?.click();
                }}
              >
                Choose preview…
              </button>
            )}
            {entry.problem && (
              <p className="field-error" role="alert">
                <Icon name="circle-alert" />
                {entry.problem}
              </p>
            )}
          </li>
        ))}
      </ul>
      <input
        ref={(input) => void (preview.current.input = input)}
        type="file"
        accept=".webp,.gif,.png,.apng"
        hidden
        aria-label="Preview picture"
        onChange={(event) => {
          const [file] = event.target.files ?? [];
          const { key } = preview.current;
          if (file && key !== undefined) void addPreview(key, file);
          event.target.value = '';
        }}
      />
      {isBusy && (
        <div
          className="progress"
          role="progressbar"
          aria-label="Upload"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
        >
          <div style={{ width: `${progress * 100}%` }} />
        </div>
      )}
    </Dialog>
  );
}
