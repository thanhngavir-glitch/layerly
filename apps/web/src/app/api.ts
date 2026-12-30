import { refreshAccount } from './account.js';
import { useAppStore } from './store.js';

export type FileRecord = {
  id: string;
  name: string;
  ownerId: string;
  /** Only its owner can open it. */
  isPrivate: boolean;
  createdAt: string;
  updatedAt: string;
  /** When the preview was last drawn. Missing until someone has opened the file. */
  thumbnailAt?: number;
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export type FailureBody = { error?: string; message?: string } | null;

/** Turns a failed request into an error to show. Status 0 means that the server was not reached. */
export function reportFailure(path: string, status: number, body?: FailureBody): ApiError {
  if (status === 0)
    return new ApiError(0, 'network', 'The server cannot be reached. Check your connection.');
  if (status === 401 && path !== '/api/auth/login') useAppStore.getState().setUser(null);
  // The page offered something that this person may not do any more.
  if (status === 403 && useAppStore.getState().user) void refreshAccount();
  return new ApiError(
    status,
    body?.error ?? 'unknown',
    body?.message ?? 'Something went wrong. Please try again.',
  );
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init.body === undefined ? {} : { 'content-type': 'application/json' },
  }).catch(() => {
    throw reportFailure(path, 0);
  });
  if (response.ok)
    return response.json().catch(() => {
      // The connection was lost in the middle of the answer.
      throw reportFailure(path, 0);
    });
  const body = (await response.json().catch(() => null)) as FailureBody;
  throw reportFailure(path, response.status, body);
}

export function send<T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: object) {
  return api<T>(path, { method, body: body && JSON.stringify(body) });
}

export function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
}
