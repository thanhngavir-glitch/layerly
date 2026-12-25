import {
  safeFileName,
  UniqueNames,
  walkNodes,
  type PsdNode,
  type Rect,
} from '@design-studio/psd-io';
import type { ExportSetting } from '../../ui/export-settings/index.js';

export type ExportTarget =
  | { kind: 'node'; node: PsdNode; parents: readonly PsdNode[] }
  | { kind: 'area'; area: Rect }
  /** Everything within the document. */
  | { kind: 'canvas'; area: Rect };
export type PlannedFile = { path: string; setting: ExportSetting };
export type PlannedTarget = { target: ExportTarget; files: PlannedFile[] };

/** Everything selected, from front to back like in the Layers panel. */
export function targetsOf(
  nodes: readonly PsdNode[],
  selected: ReadonlySet<number>,
): ExportTarget[] {
  const found: ExportTarget[] = [];
  const add = (siblings: readonly PsdNode[], parents: readonly PsdNode[]) => {
    for (const node of [...siblings].reverse()) {
      if (selected.has(node.id)) found.push({ kind: 'node', node, parents });
      if (node.children) add(node.children, [...parents, node]);
    }
  };
  add(nodes, []);
  return found;
}

/** `Banner.psd` becomes `Banner`. */
export function baseName(fileName: string): string {
  return safeFileName(fileName.replace(/\.ps[db]$/i, ''), 'Export');
}

/**
 * Decides on the names before anything is drawn. Layers with the same name are numbered, and all
 * pictures of one layer get the same number.
 */
export function planExport(
  targets: readonly ExportTarget[],
  settings: readonly ExportSetting[],
  { fileName, keepsFolders = false }: { fileName: string; keepsFolders?: boolean },
): PlannedTarget[] {
  const layerNames = new UniqueNames();
  const folderNames = new UniqueNames();
  const paths = new Map<string, UniqueNames>();
  const folders = new Map<number, string>();

  const folderOf = (parents: readonly PsdNode[]): string => {
    let folder = '';
    for (const { id, name } of parents) {
      if (!folders.has(id)) folders.set(id, folderNames.take(safeFileName(name, 'Group'), folder));
      folder = folders.get(id)!;
    }
    return folder;
  };
  return targets.map((target) => {
    const folder = keepsFolders && target.kind === 'node' ? folderOf(target.parents) : '';
    let name = baseName(fileName);
    if (target.kind === 'node') name = safeFileName(target.node.name);
    if (target.kind === 'area') name += ` ${target.area.width}x${target.area.height}`;
    const stem = layerNames.take(name, folder);
    return {
      target,
      files: settings.map((setting) => {
        const { format } = setting;
        if (!paths.has(format)) paths.set(format, new UniqueNames());
        const unique = paths.get(format)!.take(`${stem}${safeSuffix(setting.suffix)}`);
        return { path: `${unique}.${format}`, setting };
      }),
    };
  });
}

function safeSuffix(suffix: string): string {
  // With a letter in front, the rules for the start of a name do not apply.
  return safeFileName(`x${suffix}`).slice(1);
}

/** Roughly how large the files will be together. Enlarging makes a picture grow with its area. */
export function estimateBytes(
  plan: readonly PlannedTarget[],
  nodes: readonly PsdNode[],
  document: { width: number; height: number },
  isVisible: (node: PsdNode) => boolean,
): number {
  const bytesIn = (node: PsdNode): number => {
    let bytes = node.picture?.bytes ?? 0;
    for (const child of node.children ?? []) if (isVisible(child)) bytes += bytesIn(child);
    return bytes;
  };
  return plan.reduce((sum, { target, files }) => {
    const share =
      target.kind !== 'node'
        ? (target.area.width * target.area.height) / (document.width * document.height)
        : 1;
    const shown = target.kind === 'node' ? [target.node] : nodes.filter(isVisible);
    const bytes = shown.reduce((all, node) => all + bytesIn(node), 0) * share;
    return sum + files.reduce((all, { setting }) => all + bytes * setting.scale ** 2, 0);
  }, 0);
}

/** How many layers, without groups, there are among these nodes and inside them. */
export function countLayers(nodes: readonly PsdNode[]): number {
  let count = 0;
  for (const { node } of walkNodes(nodes)) if (!node.children) count += 1;
  return count;
}
