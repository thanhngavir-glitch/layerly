type Answer = { id: number; bitmap?: ImageBitmap };
type Waiting = { resolve: (bitmap: ImageBitmap) => void; reject: (error: Error) => void };
type Helper = { worker: Worker; waiting: Map<number, Waiting> };

/** The page itself and the browser need some of the computer as well. */
const MOST_HELPERS = Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
const helpers: Helper[] = [];
let count = 0;

function newHelper(): Helper {
  const worker = new Worker(new URL('./decode-worker.ts', import.meta.url), { type: 'module' });
  const waiting = new Map<number, Waiting>();
  worker.onmessage = ({ data: { id, bitmap } }: MessageEvent<Answer>) => {
    const { resolve, reject } = waiting.get(id)!;
    waiting.delete(id);
    if (bitmap) resolve(bitmap);
    else reject(new Error('A picture could not be decoded.'));
  };
  // It did not start, so nothing will ever answer.
  worker.onerror = () => {
    for (const { reject } of waiting.values()) reject(new Error('Pictures cannot be decoded.'));
    waiting.clear();
  };
  return { worker, waiting };
}

/** Decodes a picture outside of the page. The caller closes it. */
export function decodePicture(file: Blob): Promise<ImageBitmap> {
  let [helper] = [...helpers].sort((a, b) => a.waiting.size - b.waiting.size);
  if (!helper || (helper.waiting.size > 0 && helpers.length < MOST_HELPERS))
    helpers.push((helper = newHelper()));
  const { worker, waiting } = helper;
  const id = (count += 1);
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, file });
  });
}
