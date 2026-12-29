/** The only place that knows how Plane is asked. It gives nothing of an answer of Plane away. */
const TIMEOUT_MS = 10_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Anything else cannot be sent in a header, and no key of Plane has it. */
const SENDABLE = /^[\x20-\x7e]+$/;

export type PlaneProblem = 'invalid_key' | 'plane_busy' | 'not_plane';

/** Asks which workspace the key opens. */
export async function checkKey(
  address: string,
  key: string,
  timeoutMs = TIMEOUT_MS,
): Promise<{ workspaceId: string } | { problem: PlaneProblem }> {
  if (!SENDABLE.test(key)) return { problem: 'invalid_key' };
  try {
    const response = await fetch(`${address}/api/v1/layerly/`, {
      headers: { 'x-api-key': key },
      // A redirect would carry the key to another server.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      if (response.status === 401) return { problem: 'invalid_key' };
      return { problem: response.status === 429 ? 'plane_busy' : 'not_plane' };
    }
    const body = (await response.json()) as { workspace?: { id?: unknown } } | null;
    const id = body?.workspace?.id;
    return typeof id === 'string' && UUID.test(id) ? { workspaceId: id } : { problem: 'not_plane' };
  } catch {
    // Nothing answers, not in time, with a redirect, or with something that is not JSON.
    return { problem: 'not_plane' };
  }
}
