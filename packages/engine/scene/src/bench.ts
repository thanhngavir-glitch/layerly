import { DocumentStore, type NodeInput } from '@design-studio/document';
import type { TextBlock, TextShaper } from '@design-studio/renderer-api';
import { SceneGraph } from './index.js';

/** How long it takes until every instance has followed a change of its component. */
const INSTANCES = 2_000;
const LAYERS = 50;
const ROUNDS = 25;
const LIMIT_MS = 50;

const fills = (r: number, g = 0): NodeInput['fills'] => [
  { type: 'SOLID', color: { r, g, b: 0.5, a: 1 } },
];
/** Fonts need a browser. Real shapers look finished layouts up by a key like this one. */
const shaper = {
  measure: (block: TextBlock) => ({
    width: (JSON.stringify(block).length % 7) + block.text.length * 8,
    height: 19,
  }),
} as TextShaper;

async function measure(name: string, hasOwnText: boolean): Promise<boolean> {
  const store = new DocumentStore();
  const parts: string[] = [];
  let [page, component] = ['', ''];
  store.transact('setup', () => {
    page = store.createNode('PAGE');
    const library = store.createNode('PAGE');
    component = store.createNode('COMPONENT', library, { name: 'Slot', fills: fills(1) });
    for (let index = 1; index < LAYERS; index += 1) {
      const bounds = { x: index, y: index, width: 40, height: 12 };
      const isText = index === LAYERS - 1;
      parts.push(
        store.createNode(isText ? 'TEXT' : 'RECTANGLE', component, {
          name: `Layer ${index}`,
          bounds,
          fills: fills(index / LAYERS),
          ...(isText ? { characters: 'Label', textAutoResize: 'WIDTH_AND_HEIGHT' } : {}),
        }),
      );
    }
    for (let index = 0; index < INSTANCES; index += 1) {
      const bounds = { x: (index % 50) * 120, y: Math.floor(index / 50) * 120, width: 100, height: 100 };
      const id = store.createNode('INSTANCE', page, { componentRef: component, bounds });
      if (hasOwnText) store.setEntry(id, 'overrides', `${parts.at(-1)}:characters`, `Item ${index}`);
    }
  });
  const scene = new SceneGraph(store);
  scene.setTextShaper(shaper);
  scene.setPage(page);
  scene.rebuild();
  const [part, text] = [parts[0]!, parts.at(-1)!];
  const edits: Record<string, (round: number) => void> = {
    'fill of a layer': (round) => store.setProperty(part, 'fills', fills(0, round / ROUNDS)),
    'words of a text': (round) => store.setProperty(text, 'characters', `Name ${round}`),
    'place of a layer': (round) =>
      store.setProperty(part, 'bounds', { x: round, y: 0, width: 40, height: 12 }),
    'size of the component': (round) =>
      store.setProperty(component, 'bounds', { x: 0, y: 0, width: 100 + round, height: 100 }),
    'one more layer': () => void store.createNode('RECTANGLE', component),
  };
  console.log(`\n${INSTANCES} instances of ${LAYERS} layers, ${name}`);
  let isFast = true;
  for (const [edit, run] of Object.entries(edits)) {
    const times: number[] = [];
    for (let round = 1; round <= ROUNDS; round += 1) {
      // Edits come in frames of their own, and what the last one left behind is cleaned up between.
      await new Promise((resolve) => setTimeout(resolve, 4));
      store.transact('edit', () => run(round));
      const started = performance.now();
      const { upsert } = scene.rebuild();
      times.push(performance.now() - started);
      if (upsert.length !== INSTANCES) throw new Error(`${edit}: ${upsert.length} instances changed`);
    }
    times.sort((a, b) => a - b);
    const [median, p95] = [times[Math.floor(ROUNDS / 2)]!, times[Math.floor(ROUNDS * 0.95)]!];
    isFast &&= p95 < LIMIT_MS;
    console.log(`  ${edit.padEnd(24)} median ${median.toFixed(1)} ms   p95 ${p95.toFixed(1)} ms`);
  }
  scene.dispose();
  store.dispose();
  return isFast;
}

const results = [
  await measure('all the same', false),
  await measure('each with its own text', true),
];
if (results.includes(false)) throw new Error(`Slower than ${LIMIT_MS} ms`);
