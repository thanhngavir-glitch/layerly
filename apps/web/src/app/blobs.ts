import { ApiError, reportFailure, type FailureBody } from './api.js';

export type StoredBlob = { hash: string; size: number; type: string };
type Upload = { id: string; partSize: number; parts: number[] };
export type UploadOptions = {
  onProgress?: (share: number) => void;
  signal?: AbortSignal;
  /** Where files of this kind are kept, if it is not with the pictures of designs. */
  path?: string;
};

/** Above this size a file goes in parts, because proxies often refuse larger requests. */
const PART_SIZE = 32 * 1024 * 1024;
const ATTEMPTS = 5;

export const blobUrl = (hash: string) => `/api/blobs/${hash}`;

/** Stores a file and returns where to find it. A large file continues after a lost connection. */
export async function uploadBlob(file: Blob, options: UploadOptions = {}): Promise<StoredBlob> {
  const hash = await sha256(file);
  const { path: home = '/api/blobs' } = options;
  if (file.size <= PART_SIZE)
    return retry(options, () =>
      request<StoredBlob>('POST', home, file, options, {
        'x-blob-sha256': hash,
      }),
    );
  const json = { 'content-type': 'application/json' };
  const started = await retry(options, () =>
    request<Upload | { blob: StoredBlob }>(
      'POST',
      `${home}/uploads`,
      JSON.stringify({ size: file.size, sha256: hash }),
      { signal: options.signal },
      json,
    ),
  );
  if ('blob' in started) return started.blob;
  const { id, partSize } = started;
  const path = `${home}/uploads/${id}`;
  const done = new Set(started.parts);
  for (let part = 0; part * partSize < file.size; part += 1) {
    const content = file.slice(part * partSize, (part + 1) * partSize);
    const onProgress = (share: number) =>
      options.onProgress?.((part * partSize + share * content.size) / file.size);
    if (!done.has(part))
      await retry(options, () =>
        request('PUT', `${path}/parts/${part}`, content, { signal: options.signal, onProgress }),
      );
    onProgress(1);
  }
  return retry(options, () => request<StoredBlob>('POST', `${path}/complete`, undefined, options));
}

async function sha256(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Tries again when the connection was lost, but not when the server refused. */
async function retry<T>({ signal }: UploadOptions, work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      const isLost = error instanceof ApiError && (error.status === 0 || error.status >= 502);
      if (!isLost || attempt === ATTEMPTS || signal?.aborted) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
    }
  }
}

/** `fetch` cannot report how much has been sent. */
function request<T>(
  method: string,
  path: string,
  body: Blob | string | undefined,
  { onProgress, signal }: UploadOptions = {},
  headers: Record<string, string> = {},
): Promise<T> {
  return new Promise((resolve, reject) => {
    const call = new XMLHttpRequest();
    const abort = () => call.abort();
    call.open(method, path);
    if (body instanceof Blob) call.setRequestHeader('content-type', 'application/octet-stream');
    for (const [name, value] of Object.entries(headers)) call.setRequestHeader(name, value);
    call.responseType = 'json';
    call.upload.onprogress = ({ loaded, total }) => total && onProgress?.(loaded / total);
    call.onload = () => {
      if (call.status < 300) resolve(call.response as T);
      else reject(reportFailure(path, call.status, call.response as FailureBody));
    };
    call.onerror = () => reject(reportFailure(path, 0));
    call.onabort = () => reject(new DOMException('The upload was cancelled', 'AbortError'));
    call.onloadend = () => signal?.removeEventListener('abort', abort);
    signal?.addEventListener('abort', abort);
    if (signal?.aborted) return abort();
    call.send(body);
  });
}
