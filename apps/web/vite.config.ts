import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
const root = import.meta.dirname;
export default defineConfig({
  plugins: [react()],
  resolve: { alias: [
    { find: '@design-studio/document', replacement: resolve(root, '../../packages/document/src/index.ts') },
    { find: '@design-studio/scene', replacement: resolve(root, '../../packages/engine/scene/src/index.ts') },
    { find: '@design-studio/editor-engine', replacement: resolve(root, '../../packages/engine/editor/src/index.ts') },
    { find: /^@design-studio\/effects$/, replacement: resolve(root, '../../packages/engine/effects/src/index.ts') },
    { find: /^@design-studio\/psd-design$/, replacement: resolve(root, '../../packages/engine/psd-design/src/index.ts') },
    { find: /^@design-studio\/psd-io$/, replacement: resolve(root, '../../packages/engine/io/psd/src/index.ts') },
    { find: /^@design-studio\/psd-render$/, replacement: resolve(root, '../../packages/renderer/canvaskit/psd/src/index.ts') },
    { find: 'loro-crdt/nodejs/index.js', replacement: resolve(root, '../../packages/document/node_modules/loro-crdt/browser/index.js') },
    { find: 'loro-crdt', replacement: resolve(root, '../../packages/document/node_modules/loro-crdt/browser/index.js') },
    { find: 'zod', replacement: resolve(root, '../../packages/document/node_modules/zod/index.js') },
    { find: 'rbush', replacement: resolve(root, '../../packages/engine/scene/node_modules/rbush/index.js') },
    { find: 'canvaskit-wasm/bin/canvaskit.js', replacement: resolve(root, '../../packages/renderer/canvaskit/node_modules/canvaskit-wasm/bin/canvaskit.js') },
    { find: 'canvaskit-wasm', replacement: resolve(root, '../../packages/renderer/canvaskit/node_modules/canvaskit-wasm/bin/canvaskit.js') },
  ] },
  server: { port: Number(process.env.WEB_PORT ?? 4318) },
  optimizeDeps: { exclude: ['canvaskit-wasm'] },
});
