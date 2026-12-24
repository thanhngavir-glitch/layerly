import { useEffect, useRef, useState } from 'react';
import { DocumentStore } from '@design-studio/document';
import { SceneGraph } from '@design-studio/scene';
import { CanvasKitRenderer } from '@design-studio/renderer-canvaskit';

type CaseResult = { frames: number; refreshPeriodMs: number; frameDropThresholdMs: number; frameDropRatePercent: number; cpuP50Ms: number; cpuP95Ms: number; drawnNodesP50: number; drawnNodesP95: number; meetsFrameDropGate: boolean; meetsCpuGate: boolean };
type BenchmarkResult = { pipeline: string; nodes: number; target60FramePeriodMs: number; gpuRenderer: string; zoomOut: CaseResult; normalPanZoom: CaseResult };

function createDocument(): DocumentStore {
  const store = new DocumentStore(7001);
  store.transact('benchmark-seed', current => {
    const page = current.createNode('PAGE', undefined, { name: 'Benchmark' });
    const frames = Array.from({ length: 10 }, (_, frame) => current.createNode('FRAME', page, { bounds: { x: (frame % 5) * 800, y: Math.floor(frame / 5) * 800, width: 760, height: 760, }, fills: [{ type: 'SOLID', color: { r: 0.97, g: 0.97, b: 0.97, a: 1 } }], clipContent: true }));
    for (let index = 0; index < 9_990; index += 1) {
      const frame = frames[index % frames.length]!;
      const node = index % 3 === 0 ? 'RECTANGLE' : index % 3 === 1 ? 'ELLIPSE' : 'POLYGON';
      const column = index % 25;
      const row = Math.floor(index / 25) % 25;
      current.createNode(node, frame, { bounds: { x: 12 + column * 30, y: 12 + row * 30, width: 22, height: 22 }, fills: [{ type: 'SOLID', color: { r: 0.1, g: 0.4, b: 0.8, a: 1 } }], strokes: index % 7 === 0 ? [{ paints: [{ type: 'SOLID', color: { r: 1, g: 0.2, b: 0.2, a: 1 } }], weight: 1 }] : [] });
    }
  });
  return store;
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] ?? 0;
}

function median(values: number[]): number {
  return percentile(values, 0.5);
}

async function measureCase(renderer: CanvasKitRenderer, name: 'zoom-out' | 'normal'): Promise<CaseResult> {
  const rafTimes: number[] = [];
  const cpuTimes: number[] = [];
  const drawnNodes: number[] = [];
  await new Promise<void>(resolve => {
    let count = 0;
    let previous = 0;
    const step = (timestamp: number) => {
      if (previous > 0) rafTimes.push(timestamp - previous);
      previous = timestamp;
      const normal = name === 'normal';
      renderer.setViewport(normal
        ? { x: (count % 40) * 12, y: Math.floor(count / 40) * 6, zoom: 1 + (count % 20) * 0.01, width: window.innerWidth, height: 720 }
        : { x: 0, y: 0, zoom: 0.1, width: window.innerWidth, height: 720 });
      const stats = renderer.render();
      cpuTimes.push(stats.frameMs);
      drawnNodes.push(stats.visibleNodes);
      count += 1;
      if (count < 300) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });
  const refreshPeriodMs = median(rafTimes);
  const frameDropThresholdMs = refreshPeriodMs * 1.5;
  const frameDropRatePercent = rafTimes.length === 0 ? 0 : rafTimes.filter(interval => interval > frameDropThresholdMs).length / rafTimes.length * 100;
  const cpuP95Ms = percentile(cpuTimes, 0.95);
  return { frames: rafTimes.length, refreshPeriodMs, frameDropThresholdMs, frameDropRatePercent, cpuP50Ms: percentile(cpuTimes, 0.5), cpuP95Ms, drawnNodesP50: percentile(drawnNodes, 0.5), drawnNodesP95: percentile(drawnNodes, 0.95), meetsFrameDropGate: frameDropRatePercent <= 5, meetsCpuGate: cpuP95Ms <= 8 };
}

function getGpuRenderer(canvas: HTMLCanvasElement): string {
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (!gl) return 'unavailable';
  const debug = gl.getExtension('WEBGL_debug_renderer_info') as { UNMASKED_RENDERER_WEBGL: number } | null;
  return debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
}

function countNodes(store: DocumentStore): number {
  return store.getNodeIds().filter(id => store.getNode(id, false)?.type !== 'PAGE').length;
}

export default function BenchmarkPage() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [result, setResult] = useState<BenchmarkResult | null>(null);
  const [goldenReady, setGoldenReady] = useState(false);
  const isGolden = new URLSearchParams(window.location.search).has('golden');
  const isDisplayP3 = new URLSearchParams(window.location.search).has('display-p3');

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (isGolden) {
        const store = new DocumentStore(7101);
        let frame = '';
        store.transact('golden-seed', current => {
          frame = current.createNode('FRAME', undefined, { bounds: { x: 0, y: 0, width: 128, height: 128 }, fills: [{ type: 'SOLID', color: { r: 0.95, g: 0.95, b: 0.95, a: 1 } }], clipContent: true });
          current.createNode('RECTANGLE', frame, { bounds: { x: 12, y: 12, width: 54, height: 44 }, cornerRadius: 8, fills: [{ type: 'SOLID', color: { r: 0.1, g: 0.4, b: 0.8, a: 1 } }], strokes: [{ paints: [{ type: 'SOLID', color: { r: 1, g: 0.2, b: 0.1, a: 1 } }], weight: 3 }] });
          current.createNode('ELLIPSE', frame, { bounds: { x: 74, y: 30, width: 40, height: 40 }, fills: [{ type: 'SOLID', color: { r: 0.95, g: 0.7, b: 0.15, a: 1 } }] });
          const nested = current.createNode('FRAME', frame, { bounds: { x: 20, y: 78, width: 88, height: 38 }, fills: [{ type: 'SOLID', color: { r: 0.82, g: 0.9, b: 0.96, a: 1 } }], clipContent: true });
          current.createNode('RECTANGLE', nested, { bounds: { x: -12, y: 5, width: 62, height: 28 }, cornerRadius: 6, fills: [{ type: 'SOLID', color: { r: 0.2, g: 0.65, b: 0.4, a: 1 } }], strokes: [{ paints: [{ type: 'SOLID', color: { r: 0.05, g: 0.2, b: 0.1, a: 1 } }], weight: 2 }] });
        });
        const scene = new SceneGraph(store);
        const renderer = new CanvasKitRenderer();
        if (!canvas.current) return;
        const diff = scene.rebuild();
        await renderer.init(canvas.current, { colorSpace: isDisplayP3 ? 'display-p3' : 'srgb' });
        renderer.applySceneDiff(diff);
        renderer.setViewport({ x: 0, y: 0, zoom: 1, width: 128, height: 128 });
        if (new URLSearchParams(window.location.search).has('overlay')) renderer.setOverlay([
          { kind: 'outline', closed: true, color: [0.1, 0.45, 1, 1], points: [{ x: 10, y: 10 }, { x: 68, y: 10 }, { x: 68, y: 58 }, { x: 10, y: 58 }] },
          { kind: 'handle', center: { x: 11, y: 11 }, size: 6, color: [0.1, 0.45, 1, 1] },
        ]);
        renderer.render();
        if (active) setGoldenReady(true);
        return;
      }
      const store = createDocument();
      const scene = new SceneGraph(store);
      const renderer = new CanvasKitRenderer();
      if (!canvas.current) return;
      try {
        const initialDiff = scene.rebuild();
        await renderer.init(canvas.current, { colorSpace: 'srgb' });
        renderer.applySceneDiff(initialDiff);
        const zoomOut = await measureCase(renderer, 'zoom-out');
        const normalPanZoom = await measureCase(renderer, 'normal');
        if (active) setResult({ pipeline: 'DocumentStore → SceneGraph → CanvasKitRenderer', nodes: countNodes(store), target60FramePeriodMs: 1000 / 60, gpuRenderer: getGpuRenderer(canvas.current), zoomOut, normalPanZoom });
        renderer.dispose();
        scene.dispose();
      } catch (error) {
        console.error(error);
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [isGolden, isDisplayP3]);

  return (
    <main style={{ fontFamily: 'system-ui', padding: 16 }}>
      <h1>{isGolden ? 'Golden scene' : 'Benchmark Canvas'}</h1>
      {isGolden ? <pre data-testid="golden-ready">{goldenReady ? 'ready' : 'Drawing…'}</pre> : <><p>DocumentStore → SceneGraph → CanvasKitRenderer, 10,000 nodes, zoomed out and panning, 300 animation frames each</p><pre data-testid="benchmark-result">{result ? JSON.stringify(result, null, 2) : 'Measuring…'}</pre></>}
      <canvas ref={canvas} data-testid={isGolden ? 'golden-canvas' : 'benchmark-canvas'} width={isGolden ? 128 : window.innerWidth} height={isGolden ? 128 : 720} style={isGolden ? { position: 'fixed', top: 200, left: 16, width: 128, height: 128 } : { border: '1px solid #ddd', width: '100%', height: 400 }} />
    </main>
  );
}
