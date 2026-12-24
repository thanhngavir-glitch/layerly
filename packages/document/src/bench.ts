import { LoroDoc } from 'loro-crdt/nodejs/index.js';
import { DocumentStore } from './store.js';

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] ?? 0;
}

let state = 0x9e3779b9;
function randomInt(max: number): number {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return Math.abs(state) % max;
}

const store = new DocumentStore(10);
const nodeIds: string[] = [];
const frameIds: string[] = [];
store.transact('seed', current => {
  const page = current.createNode('PAGE', undefined, { name: 'Benchmark' });
  for (let i = 0; i < 100; i += 1) frameIds.push(current.createNode('FRAME', page, { name: `Frame ${i}`, bounds: { x: (i % 10) * 120, y: Math.floor(i / 10) * 120, width: 110, height: 110 } }));
  for (let i = 0; i < 9_900; i += 1) nodeIds.push(current.createNode(i % 4 === 0 ? 'ELLIPSE' : 'RECTANGLE', frameIds[i % frameIds.length], { name: `Node ${i}`, bounds: { x: i % 10, y: Math.floor(i / 10) % 10, width: 20, height: 20 } }));
});

const operations = 50_000;
const historyStart = performance.now();
for (let i = 0; i < operations; i += 1) {
  const nodeId = nodeIds[randomInt(nodeIds.length)]!;
  const operation = randomInt(5);
  store.transact('benchmark-history', current => {
    if (operation === 0) current.setProperty(nodeId, 'name', `Node ${i}`);
    else if (operation === 1) current.setProperty(nodeId, 'opacity', (i % 100) / 100);
    else if (operation === 2) current.setProperty(nodeId, 'bounds', { x: randomInt(1000), y: randomInt(1000), width: 20, height: 20 });
    else if (operation === 3) current.setProperty(nodeId, 'fills', [{ type: 'SOLID', color: { r: (i % 10) / 10, g: 0.4, b: 0.8, a: 1 } }]);
    else current.moveNode(nodeId, frameIds[randomInt(frameIds.length)]);
  });
}
const historyMs = performance.now() - historyStart;
const snapshot = store.snapshot();
store.dispose();

const loroFromSnapshotTimes: number[] = [];
const loroImportTimes: number[] = [];
const documentStoreFromSnapshotTimes: number[] = [];
const legacyDocumentStoreImportTimes: number[] = [];
for (let i = 0; i < 5; i += 1) {
  let start = performance.now();
  const rawSnapshotDoc = LoroDoc.fromSnapshot(snapshot);
  loroFromSnapshotTimes.push(performance.now() - start);
  rawSnapshotDoc.free();

  start = performance.now();
  const rawImportDoc = new LoroDoc();
  rawImportDoc.import(snapshot);
  loroImportTimes.push(performance.now() - start);
  rawImportDoc.free();
}

let loaded: DocumentStore | undefined;
for (let i = 0; i < 5; i += 1) {
  const start = performance.now();
  const candidate = DocumentStore.fromSnapshot(snapshot, 20 + i);
  documentStoreFromSnapshotTimes.push(performance.now() - start);
  if (i === 4) loaded = candidate;
  else candidate.dispose();
}
for (let i = 0; i < 3; i += 1) {
  const start = performance.now();
  const candidate = new DocumentStore(40 + i);
  candidate.importRemote(snapshot);
  legacyDocumentStoreImportTimes.push(performance.now() - start);
  candidate.dispose();
}
const commitStart = performance.now();
loaded!.transact('single-property-commit', current => current.setProperty(nodeIds[0]!, 'opacity', 0.75));
const commitMs = performance.now() - commitStart;
const memoryBytes = loaded!.doc.memoryStats().totalBytes;
loaded!.dispose();
console.log(JSON.stringify({
  nodes: 10_001,
  operations,
  snapshotBytes: snapshot.byteLength,
  historyMs,
  loroFromSnapshotP95Ms: percentile(loroFromSnapshotTimes, 0.95),
  loroFromSnapshotSamplesMs: loroFromSnapshotTimes,
  loroImportP95Ms: percentile(loroImportTimes, 0.95),
  loroImportSamplesMs: loroImportTimes,
  documentStoreFromSnapshotP95Ms: percentile(documentStoreFromSnapshotTimes, 0.95),
  documentStoreFromSnapshotSamplesMs: documentStoreFromSnapshotTimes,
  legacyDocumentStoreImportSamplesMs: legacyDocumentStoreImportTimes,
  commitMs,
  memoryBytes,
}, null, 2));
