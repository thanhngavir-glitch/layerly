import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

let canvasKit: Promise<any> | undefined;

/** CanvasKit for Node, which draws on the processor and needs no window. */
export function loadCanvasKit(): Promise<any> {
  const require = createRequire(import.meta.url);
  const main = require.resolve('canvaskit-wasm/bin/canvaskit.js');
  canvasKit ??= require(main)({ locateFile: (file: string) => join(dirname(main), file) });
  return canvasKit!;
}
