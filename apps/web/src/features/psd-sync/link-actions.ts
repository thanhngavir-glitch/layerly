import { errorMessage } from '../../app/api.js';
import { showToast } from '../../ui/Toast.js';
import type { PsdFile } from '../psd-library/library.js';
import { openSyncDialog, syncDialog } from './dialogs-state.js';
import { pickers, type LocalFile, type LocalFolder } from './local-files.js';
import { pickFiles, pickFolder, sync } from './sync.js';

export type FileWithHandle = { file: File; handle?: LocalFile };

/** Nothing when this browser has no picker that keeps access to what is picked. */
export function pickUploads(): Promise<FileWithHandle[]> | undefined {
  if (!pickers()) return undefined;
  return pickFiles(true).then((handles) =>
    Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle }))),
  );
}

/** What was dropped, with access to it where the browser gives that. */
export async function droppedFiles(transfer: DataTransfer): Promise<FileWithHandle[]> {
  const files = [...transfer.files];
  type Item = DataTransferItem & {
    getAsFileSystemHandle?(): Promise<LocalFile | LocalFolder | null>;
  };
  const items = ([...transfer.items] as Item[]).filter(({ kind }) => kind === 'file');
  // The list is empty after the event, so everything has to be asked for at once.
  const asked = items.map((item) => item.getAsFileSystemHandle?.().catch(() => null));
  const handles = await Promise.all(asked);
  if (handles.length !== files.length) return files.map((file) => ({ file }));
  return files.map((file, index) => {
    const handle = handles[index];
    return handle?.kind === 'file' ? { file, handle } : { file };
  });
}

/** Asks for permission to change files that were linked without it. */
async function askFor(linkIds: string[]): Promise<void> {
  const { engine } = sync.value!;
  const missing: string[] = [];
  for (const { id, handle } of engine.links.value)
    if (linkIds.includes(id) && (await handle.queryPermission({ mode: 'readwrite' })) !== 'granted')
      missing.push(id);
  if (missing.length === 0) return;
  const open = syncDialog.value;
  const before = open?.kind === 'allow' ? open.linkIds : [];
  openSyncDialog({ kind: 'allow', linkIds: [...before, ...missing] });
}

/** Files that were uploaded stay linked to where they came from. */
export async function linkUploaded(psd: PsdFile, handle: LocalFile, hash: string): Promise<void> {
  const { engine } = sync.value ?? {};
  if (!engine) return;
  const file = { handle, place: [handle.name], receives: true, synced: hash };
  // The name of the folder comes with the first comparison.
  const id = await engine.connect(psd, '', file);
  await engine.update(id);
  await askFor([id]);
}

/** Links a file of the library to one that is on this computer already. */
export async function linkFile(psd: PsdFile, folder: string): Promise<void> {
  const { engine } = sync.value ?? {};
  if (!engine) return openSyncDialog({ kind: 'unavailable', psd });
  try {
    const [handle] = await pickFiles(false);
    if (!handle) return;
    const file = { handle, place: [handle.name], receives: true, synced: null };
    const id = await engine.connect(psd, folder, file);
    const state = await engine.update(id);
    if (state?.kind === 'synced') showToast(`${handle.name} is linked`);
    await askFor([id]);
  } catch (error) {
    showToast(errorMessage(error));
  }
}

/** Everything in a folder on this computer follows a folder of the library. */
export async function linkFolder(projectId: string, folder: string): Promise<void> {
  const { engine } = sync.value ?? {};
  if (!engine) return openSyncDialog({ kind: 'unavailable' });
  try {
    const handle = await pickFolder('psd-folder');
    if (!handle) return;
    await engine.connectFolder(projectId, folder, handle);
    openSyncDialog({ kind: 'files' });
    await engine.scanFolders();
  } catch (error) {
    showToast(errorMessage(error));
  }
}
