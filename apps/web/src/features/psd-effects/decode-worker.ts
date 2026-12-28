/** Turns files into pictures, away from the page, because Safari would stop the page for it. */
const scope = self as unknown as {
  onmessage: (event: MessageEvent<{ id: number; file: Blob }>) => void;
  postMessage(message: unknown, transfer: Transferable[]): void;
};

scope.onmessage = async ({ data: { id, file } }) => {
  try {
    const bitmap = await createImageBitmap(file, {
      ...({ premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' } as const),
    });
    scope.postMessage({ id, bitmap }, [bitmap]);
  } catch {
    scope.postMessage({ id }, []);
  }
};
