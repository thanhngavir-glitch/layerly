import { errorMessage, send, type FileRecord } from '../app/api.js';
import { navigate } from '../app/router.js';
import { showToast } from '../ui/Toast.js';

export async function createFile(): Promise<void> {
  try {
    const file = await send<FileRecord>('POST', '/api/files', { name: 'Untitled' });
    navigate(`/editor/${file.id}`);
  } catch (error) {
    showToast(errorMessage(error));
  }
}
