import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { useAppStore } from '../../app/store.js';
import { Dialog } from '../../ui/Dialog.js';
import { Icon } from '../../ui/Icon.js';
import { showToast } from '../../ui/Toast.js';
import { openFolder, type Person, type PsdFile } from '../psd-library/library.js';
import { describeLink } from './describe-link.js';
import { closeSyncDialog, openSyncDialog } from './dialogs-state.js';
import type { Link } from './link.js';
import { startEditing } from './sync-api.js';
import { pickFolder, type Sync } from './sync.js';

type Step =
  | { kind: 'working' }
  /** Somebody else is working on it. */
  | { kind: 'warning'; editors: Person[] }
  | { kind: 'choose-folder' }
  /** Access to the folder or the file has to be given again. */
  | { kind: 'allow'; run: () => Promise<unknown> }
  | { kind: 'ready'; link: Link }
  | { kind: 'failed'; message: string };

export const namesOf = (people: readonly Person[]) =>
  new Intl.ListFormat('en').format(people.map(({ name }) => name));

/** Gets the newest version of a file onto this computer and says where it is. */
export function EditDialog({ psd, sync: { engine, store } }: { psd: PsdFile; sync: Sync }) {
  const me = useAppStore((state) => state.user);
  const others = psd.editors.filter(({ id }) => id !== me?.id);
  const [step, setStep] = useState<Step>(
    others.length > 0 ? { kind: 'warning', editors: others } : { kind: 'working' },
  );
  const isOpen = useRef(true);
  const show = (next: Step) => isOpen.current && setStep(next);

  const prepare = async () => {
    show({ kind: 'working' });
    try {
      const { project } = await openFolder(psd.projectId);
      let link = engine.linkOf(psd.id);
      if (link && (await link.handle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
        const { id } = link;
        return show({ kind: 'allow', run: () => engine.allow([id]) });
      }
      let state = link && (await engine.update(link.id, true));
      if (!link || (state?.kind === 'disconnected' && state.reason === 'missing')) {
        const root = await store.workFolder();
        if (!root) return show({ kind: 'choose-folder' });
        if ((await root.queryPermission({ mode: 'readwrite' })) !== 'granted')
          return show({ kind: 'allow', run: () => root.requestPermission({ mode: 'readwrite' }) });
        state = await engine.update(await engine.createFile(root, psd, project.name), true);
      }
      link = engine.linkOf(psd.id);
      if (!link || !isOpen.current) return;
      if (state?.kind === 'conflict') return openSyncDialog({ kind: 'conflict', linkId: link.id });
      if (state?.kind !== 'synced') {
        const { label, detail } = describeLink(link, state);
        return show({ kind: 'failed', message: detail ?? label });
      }
      await startEditing(psd.id);
      show({ kind: 'ready', link });
    } catch (error) {
      const isMissing = (error as { name?: string }).name === 'NotFoundError';
      // The folder for editing was moved or deleted.
      show(
        isMissing ? { kind: 'choose-folder' } : { kind: 'failed', message: errorMessage(error) },
      );
    }
  };
  useEffect(() => {
    isOpen.current = true;
    if (others.length === 0) void prepare();
    return () => {
      isOpen.current = false;
    };
  }, []);

  const choose = async () => {
    const folder = await pickFolder('psd-work');
    if (!folder) return;
    await store.putWorkFolder(folder);
    await prepare();
  };
  const allow = async (run: () => Promise<unknown>) => {
    await run();
    await prepare();
  };
  const button = (label: string, run: () => void, isMain = true) => (
    <button
      className={`btn btn--${isMain ? 'primary' : 'secondary'} btn--md`}
      type="button"
      onClick={run}
    >
      {label}
    </button>
  );
  const cancel = button('Cancel', closeSyncDialog, false);

  let content;
  let footer;
  if (step.kind === 'warning') {
    const names = namesOf(step.editors);
    content = (
      <p className="dlg-text">
        <b>
          {names} {step.editors.length > 1 ? 'are' : 'is'} editing this file.
        </b>{' '}
        If you both save, nothing is lost, but one of you has to choose between two versions.
      </p>
    );
    footer = (
      <>
        {cancel}
        {button('Edit anyway', () => void prepare())}
      </>
    );
  } else if (step.kind === 'choose-folder') {
    content = (
      <p className="dlg-text">
        Choose a folder on this computer for the files you edit. They are saved there in the same
        folders as in the library. You choose it only once.
      </p>
    );
    footer = (
      <>
        {cancel}
        {button('Choose folder', () => void choose())}
      </>
    );
  } else if (step.kind === 'allow') {
    content = (
      <p className="dlg-text">
        The browser asks whether this page may change the file on this computer. Choose “Allow on
        every visit” so that it does not ask again.
      </p>
    );
    const { run } = step;
    footer = (
      <>
        {cancel}
        {button('Continue', () => void allow(run))}
      </>
    );
  } else if (step.kind === 'ready') {
    const { place } = step.link;
    const name = place.at(-1)!;
    content = (
      <>
        <p className="dlg-text">The newest version is on this computer. Open it in Photoshop:</p>
        <div className="sync-place">
          <Icon name="file" />
          <div>
            <b>{name}</b>
            {place.length > 1 && <span>in {place.slice(0, -1).join(' › ')}</span>}
          </div>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={() =>
              void navigator.clipboard.writeText(name).then(
                () => showToast('File name copied'),
                () => showToast('The name could not be copied'),
              )
            }
          >
            Copy name
          </button>
        </div>
        <p className="dlg-text">
          Press Save in Photoshop as always. The library updates by itself while Design Studio is
          open. Press “Done editing” when you are finished.
        </p>
      </>
    );
    footer = button('OK', closeSyncDialog);
  } else if (step.kind === 'failed') {
    content = <p className="dlg-text">{step.message}</p>;
    footer = (
      <>
        {cancel}
        {button('Try again', () => void prepare())}
      </>
    );
  } else
    content = (
      <p className="dlg-text sync-busy" role="status">
        <span className="spinner" aria-hidden="true" />
        Getting the newest version…
      </p>
    );
  return (
    <Dialog title={`Edit ${psd.name} in Photoshop`} onClose={closeSyncDialog} footer={footer}>
      {content}
    </Dialog>
  );
}
