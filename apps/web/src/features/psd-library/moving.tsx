import { useEffect, useMemo, useState } from 'react';
import { ApiError, errorMessage } from '../../app/api.js';
import { Dialog } from '../../ui/Dialog.js';
import { Icon } from '../../ui/Icon.js';
import { showToast } from '../../ui/Toast.js';
import { counted, listFolders, moveFiles, type PsdFile, type PsdFolder } from './library.js';
import { inOrder, pathOf, type Placed } from './tree.js';

type Named = Pick<PsdFolder, 'id' | 'name'>;
type Files = readonly Pick<PsdFile, 'id' | 'name'>[];
type Question = { files: Files; folder: Named; message: string };

/** Moves files into another folder, after a dialog or right away, and asks when names are in use. */
export function useMoving(currentId: string, onMoved: () => void) {
  const [picking, setPicking] = useState<Files>();
  const [question, setQuestion] = useState<Question>();

  /** Throws when it did not work. */
  const move = async (files: Files, folder: Named, onConflict?: 'keep-both' | 'skip') => {
    try {
      const { moved, skipped } = await moveFiles(
        files.map(({ id }) => id),
        folder.id,
        onConflict,
      );
      const left = skipped.length > 0 ? ` ${counted(skipped.length, 'file')} stayed here.` : '';
      if (moved.length > 0)
        showToast(
          `${moved.length === 1 ? `“${moved[0]!.name}”` : counted(moved.length, 'file')} moved to “${folder.name}”.${left}`,
        );
      else showToast(left ? `Nothing was moved.${left}` : 'These files are not here any more.');
      onMoved();
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'name_taken')) throw error;
      setQuestion({ files, folder, message: error.message });
    }
  };
  return {
    ask: (files: Files) => setPicking(files),
    drop: (files: Files, folder: Named) =>
      void move(files, folder).catch((error) => showToast(errorMessage(error))),
    dialogs: (
      <>
        {picking && (
          <PickFolderDialog
            files={picking}
            currentId={currentId}
            onClose={() => setPicking(undefined)}
            onPick={async (folder) => {
              await move(picking, folder);
              setPicking(undefined);
            }}
          />
        )}
        {question && !picking && (
          <TakenDialog
            {...question}
            onClose={() => setQuestion(undefined)}
            onAnswer={async (answer) => {
              await move(question.files, question.folder, answer);
              setQuestion(undefined);
            }}
          />
        )}
      </>
    ),
  };
}

function PickFolderDialog({
  files,
  currentId,
  onClose,
  onPick,
}: {
  files: Files;
  currentId: string;
  onClose: () => void;
  onPick: (folder: Named) => Promise<void>;
}) {
  const [folders, setFolders] = useState<Placed[]>();
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [isBusy, setBusy] = useState(false);
  const load = () => {
    setFailure(undefined);
    listFolders().then(
      (all) => setFolders(inOrder(all.filter(({ role }) => role === 'editor'))),
      (error) => setFailure(errorMessage(error)),
    );
  };
  useEffect(load, []);
  const shown = useMemo(() => {
    const text = query.trim().toLowerCase();
    return (folders ?? []).filter(({ name }) => name.toLowerCase().includes(text));
  }, [folders, query]);
  // What is not in the list any more cannot be meant.
  const target = shown.find(({ id }) => id === chosen);
  const submit = async () => {
    if (!target || isBusy) return;
    setBusy(true);
    try {
      await onPick(target);
    } catch (error) {
      setBusy(false);
      setFailure(errorMessage(error));
      if (error instanceof ApiError && error.status === 404)
        listFolders().then(
          (all) => setFolders(inOrder(all)),
          () => undefined,
        );
    }
  };
  return (
    <Dialog
      title={
        files.length === 1 ? `Move “${files[0]!.name}”` : `Move ${counted(files.length, 'file')}`
      }
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn--primary btn--md"
            type="submit"
            form="move-files"
            disabled={!target || isBusy}
          >
            Move
          </button>
        </>
      }
    >
      <form
        id="move-files"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <input
          className="input"
          type="search"
          autoFocus
          autoComplete="off"
          placeholder="Find a folder"
          aria-label="Find a folder"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="pick-folder" role="radiogroup" aria-label="Folders">
          {!folders && !failure && <p className="pick-folder__note">Loading folders…</p>}
          {folders && shown.length === 0 && (
            <p className="pick-folder__note">
              {query ? `No folders match “${query}”.` : 'There is no other folder yet.'}
            </p>
          )}
          {shown.map((folder) => {
            const isHere = folder.id === currentId;
            const place = query ? pathOf(folder, folders!) : '';
            return (
              <label
                key={folder.id}
                className={`pick-folder__row${folder.id === chosen ? ' is-selected' : ''}`}
                style={{ paddingLeft: query ? undefined : `${8 + folder.depth * 20}px` }}
              >
                <input
                  type="radio"
                  className="sr-only"
                  name="folder"
                  aria-label={isHere ? `${folder.name}, the files are here` : folder.name}
                  checked={folder.id === chosen}
                  disabled={isHere}
                  onChange={() => {
                    setChosen(folder.id);
                    setFailure(undefined);
                  }}
                />
                <Icon name="folder" />
                <span className="pick-folder__name">{folder.name}</span>
                {isHere && <small>The files are here</small>}
                {!isHere && place && <small>in {place}</small>}
              </label>
            );
          })}
        </div>
        {failure && (
          <div className="form-error" role="alert">
            {failure}
          </div>
        )}
        {failure && !folders && (
          <button className="btn btn--secondary btn--md" type="button" onClick={load}>
            Try again
          </button>
        )}
      </form>
    </Dialog>
  );
}

function TakenDialog({
  files,
  message,
  onClose,
  onAnswer,
}: Question & {
  onClose: () => void;
  onAnswer: (answer: 'keep-both' | 'skip') => Promise<void>;
}) {
  const [isBusy, setBusy] = useState(false);
  const answer = (choice: 'keep-both' | 'skip') => {
    setBusy(true);
    onAnswer(choice).catch((error) => {
      setBusy(false);
      showToast(errorMessage(error));
    });
  };
  return (
    <Dialog
      title="This name is in use"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={onClose}>
            Cancel
          </button>
          {files.length > 1 && (
            <button
              className="btn btn--secondary btn--md"
              type="button"
              disabled={isBusy}
              onClick={() => answer('skip')}
            >
              Move only the others
            </button>
          )}
          <button
            className="btn btn--primary btn--md"
            type="button"
            disabled={isBusy}
            onClick={() => answer('keep-both')}
          >
            Keep both
          </button>
        </>
      }
    >
      <p className="dlg-text">
        {message} Nothing was moved yet. “Keep both” gives a number to what you move, and changes
        nothing in the files that are there.
      </p>
    </Dialog>
  );
}
