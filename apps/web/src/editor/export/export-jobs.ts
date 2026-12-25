import type { ExportSetting } from '@design-studio/document';
import type { EditorController } from '@design-studio/editor-engine';
import type { CanvasKitRenderer } from '@design-studio/renderer-canvaskit';
import { showToast } from '../../ui/Toast.js';
import type { EditorSession } from '../session.js';
import { describeWarnings, downloadAll, exportLayers, type ExportedFile } from './export-layers.js';

/** One layer in one format. */
export type ExportJob = { nodeId: string; setting: ExportSetting };

export const SCALES = [0.5, 1, 1.5, 2, 3, 4];
export const DEFAULT_SETTING: ExportSetting = { format: 'PNG', scale: 1, suffix: '' };
const FAILED = 'The export did not work. Try again.';

export const isScaled = ({ format }: ExportSetting) => format === 'PNG' || format === 'JPG';

const suffixFor = ({ format, scale }: Pick<ExportSetting, 'format' | 'scale'>) =>
  scale === 1 || format === 'SVG' || format === 'PDF' ? '' : `@${scale}x`;

/** Changes a setting. A suffix that was not typed by hand keeps telling the size. */
export function changeSetting(setting: ExportSetting, change: Partial<ExportSetting>): ExportSetting {
  const next = { ...setting, ...change };
  const isAutomatic = change.suffix === undefined && setting.suffix === suffixFor(setting);
  return isAutomatic ? { ...next, suffix: suffixFor(next) } : next;
}

/** Another setting for a layer, in the next size that it does not have yet. */
export function nextSetting(settings: readonly ExportSetting[]): ExportSetting {
  const used = new Set(settings.filter(isScaled).map(({ scale }) => scale));
  const scale = [1, 2, 3, 4, 0.5, 1.5].find((each) => !used.has(each)) ?? 1;
  return { format: 'PNG', scale, suffix: suffixFor({ format: 'PNG', scale }) };
}

/** What is exported without asking: the settings of layers, or a plain PNG for a layer without. */
export function jobsFor(controller: EditorController, nodeIds: readonly string[]): ExportJob[] {
  return nodeIds.flatMap((nodeId) => {
    const settings = controller.scene.getNode(nodeId)?.properties.exportSettings ?? [];
    return (settings.length > 0 ? settings : [DEFAULT_SETTING]).map((setting) => ({ nodeId, setting }));
  });
}

/** The selected layers, or everything on the page that has been given export settings. */
export function layersToExport(controller: EditorController): string[] {
  const { nodeIds } = controller.selection.value;
  if (nodeIds.length > 0) return [...nodeIds];
  const { scene, pageId } = controller;
  const found: string[] = [];
  const visit = (id: string) => {
    const node = scene.getNode(id);
    if (node?.properties.exportSettings.length) found.push(id);
    // The settings of layers inside of an instance are meant for the component.
    if (node?.component === undefined) node?.children.forEach(visit);
  };
  if (pageId) scene.getNode(pageId)?.children.forEach(visit);
  return found;
}

/** Writes the files one after another and saves them, several in one zip file. */
export async function runExport(session: EditorSession, jobs: readonly ExportJob[]): Promise<boolean> {
  const { controller, exporting } = session;
  if (exporting.value || jobs.length === 0) return false;
  exporting.publish(true);
  try {
    const files: ExportedFile[] = [];
    for (const { nodeId, setting } of jobs) {
      // Drawing keeps the page busy, so the page gets a moment to show what is going on.
      await new Promise((resolve) => setTimeout(resolve));
      files.push(await exportLayers(controller, rendererOf(session), [nodeId], setting));
    }
    const page = controller.pageId && controller.scene.getNode(controller.pageId)?.name;
    await downloadAll(files, page || 'Export');
    const warning = describeWarnings(files.flatMap(({ warnings }) => warnings));
    const done = files.length === 1 ? `Exported ${files[0]!.name}.` : `Exported ${files.length} files.`;
    showToast(warning ? `${done} ${warning}` : done);
    return true;
  } catch (error) {
    showToast(problemOf(error));
    return false;
  } finally {
    exporting.publish(false);
  }
}

export function copyAsPng(session: EditorSession): void {
  const { controller } = session;
  const ids = controller.selection.value.nodeIds;
  const png = exportCopy(session, ids, 'PNG').then(
    ({ bytes, type }) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type }),
  );
  // Safari only allows copying while the click is handled, so it gets the promise right away.
  void copied(png, () => navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]), 'PNG');
}

export function copyAsSvg(session: EditorSession): void {
  const ids = session.controller.selection.value.nodeIds;
  const svg = exportCopy(session, ids, 'SVG').then(({ bytes, warnings }) => {
    if (warnings.length > 0) showToast(describeWarnings(warnings));
    return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'text/plain' });
  });
  void copied(svg, () => navigator.clipboard.write([new ClipboardItem({ 'text/plain': svg })]), 'SVG');
}

const exportCopy = async (session: EditorSession, ids: readonly string[], format: 'PNG' | 'SVG') =>
  exportLayers(session.controller, rendererOf(session), ids, { ...DEFAULT_SETTING, format });

async function copied(content: Promise<Blob>, write: () => Promise<void>, format: string): Promise<void> {
  try {
    const written = write();
    // A problem with the layers says more than the browser does about not getting any content.
    await content.catch((error: unknown) => {
      written.catch(() => undefined);
      throw new ExportProblem(problemOf(error));
    });
    await written;
    showToast(`Copied as ${format}`);
  } catch (error) {
    content.catch(() => undefined);
    showToast(
      error instanceof ExportProblem ? error.message : 'The browser did not allow copying. Use Export instead.',
    );
  }
}

class ExportProblem extends Error {}

function rendererOf({ renderer }: EditorSession): CanvasKitRenderer {
  if (!renderer) throw new RangeError('The canvas is still loading. Try again in a moment.');
  return renderer;
}

/** Errors with a text for people are range errors, for example a picture that is too large. */
function problemOf(error: unknown): string {
  return error instanceof RangeError && !(error as { code?: unknown }).code ? error.message : FAILED;
}
