import type { DocumentStore } from '@design-studio/document';
import { identityMatrix, multiplyMatrix, rotateMatrix, translateMatrix, transformRect, type Matrix, type PathData, type Rect } from '@design-studio/geometry';
import type { RenderNode, SceneDiff } from '@design-studio/renderer-api';

export type SceneNode = { id: string; parentId: string | null; absoluteTransform: Matrix; bounds: Rect; renderNode: RenderNode; children: string[] };
type ClipState = { path: PathData; transform: Matrix };

function pathForNode(type: string, properties: any): PathData | undefined {
  const { width, height } = properties.bounds;
  if (type === 'VECTOR' || type === 'BOOLEAN_OPERATION') return properties.path;
  if (type === 'ELLIPSE') {
    const cx = width / 2;
    const cy = height / 2;
    const k = 0.5522847498;
    return { windingRule: 'NONZERO', commands: [
      { command: 'M', values: [cx, 0] },
      { command: 'C', values: [cx + width * k / 2, 0, width, cy - height * k / 2, width, cy] },
      { command: 'C', values: [width, cy + height * k / 2, cx + width * k / 2, height, cx, height] },
      { command: 'C', values: [cx - width * k / 2, height, 0, cy + height * k / 2, 0, cy] },
      { command: 'C', values: [0, cy - height * k / 2, cx - width * k / 2, 0, cx, 0] },
      { command: 'Z', values: [] },
    ] };
  }
  if (type === 'POLYGON' || type === 'STAR') {
    const sides = Math.max(3, properties.sides);
    const points: number[][] = [];
    const count = type === 'STAR' ? sides * 2 : sides;
    for (let index = 0; index < count; index += 1) {
      const radius = type === 'STAR' && index % 2 === 1 ? properties.innerRadiusRatio : 1;
      const angle = -Math.PI / 2 + (index / count) * Math.PI * 2;
      points.push([width / 2 + Math.cos(angle) * width / 2 * radius, height / 2 + Math.sin(angle) * height / 2 * radius]);
    }
    return { windingRule: 'NONZERO', commands: [{ command: 'M', values: points[0]! }, ...points.slice(1).map(point => ({ command: 'L' as const, values: point })), { command: 'Z', values: [] }] };
  }
  if (type === 'LINE') return { windingRule: 'NONZERO', commands: [{ command: 'M', values: [0, 0] }, { command: 'L', values: [width, height] }] };
  if (properties.path) return properties.path;
  const radii = properties.cornerRadii as number[];
  const radius = Math.min(Math.max(properties.cornerRadius, ...radii), width / 2, height / 2);
  if (radius <= 0) return { windingRule: 'NONZERO', commands: [{ command: 'M', values: [0, 0] }, { command: 'L', values: [width, 0] }, { command: 'L', values: [width, height] }, { command: 'L', values: [0, height] }, { command: 'Z', values: [] }] };
  return { windingRule: 'NONZERO', commands: [{ command: 'M', values: [radius, 0] }, { command: 'L', values: [width - radius, 0] }, { command: 'Q', values: [width, 0, width, radius] }, { command: 'L', values: [width, height - radius] }, { command: 'Q', values: [width, height, width - radius, height] }, { command: 'L', values: [radius, height] }, { command: 'Q', values: [0, height, 0, height - radius] }, { command: 'L', values: [0, radius] }, { command: 'Q', values: [0, 0, radius, 0] }, { command: 'Z', values: [] }] };
}

function colorFromPaint(paint: any, fallback: [number, number, number, number]): [number, number, number, number] {
  return [paint?.color?.r ?? fallback[0], paint?.color?.g ?? fallback[1], paint?.color?.b ?? fallback[2], paint?.color?.a ?? fallback[3]];
}

export class SceneGraph {
  private readonly nodes = new Map<string, SceneNode>();
  private readonly dirty = new Set<string>();
  private readonly dirtySubtrees = new Set<string>();
  private unsubscribe?: () => void;

  constructor(private readonly store: DocumentStore) {
    this.unsubscribe = store.onChange(event => {
      if (event.nodeId === '*') {
        for (const id of store.getNodeIds()) this.dirtySubtrees.add(id);
        return;
      }
      this.dirty.add(event.nodeId);
      if (event.key === '__tree' || event.key === 'bounds' || event.key === 'transform') this.dirtySubtrees.add(event.nodeId);
    });
  }

  dispose(): void { this.unsubscribe?.(); this.nodes.clear(); this.dirty.clear(); this.dirtySubtrees.clear(); }

  rebuild(): SceneDiff {
    const ids = new Set(this.store.getNodeIds());
    const remove = [...this.nodes.keys()].filter(id => !ids.has(id));
    for (const id of remove) this.nodes.delete(id);
    const initial = this.nodes.size === 0;
    const roots = initial ? this.store.getChildren() : [...new Set([...this.dirty, ...this.dirtySubtrees])];
    const upsert: RenderNode[] = [];
    const visited = new Set<string>();
    for (const root of roots) {
      if (!ids.has(root) || visited.has(root)) continue;
      const parent = this.store.parentOf(root);
      if (parent && (this.dirtySubtrees.has(parent) || this.dirty.has(parent))) continue;
      this.updateSubtree(root, upsert, visited, this.dirtySubtrees.has(root));
    }
    this.dirty.clear();
    this.dirtySubtrees.clear();
    return { upsert, remove };
  }

  getNode(id: string): SceneNode | undefined { return this.nodes.get(id); }
  getRenderTree(): RenderNode[] { return [...this.nodes.values()].map(node => node.renderNode); }

  private updateSubtree(id: string, upsert: RenderNode[], visited: Set<string>, inheritedDirty = false, inheritedClip?: ClipState): void {
    const documentNode = this.store.getNode(id, false);
    if (!documentNode) return;
    visited.add(id);
    const parentId = documentNode.parentId;
    const parent = parentId ? this.nodes.get(parentId) : undefined;
    const local = multiplyMatrix(translateMatrix(documentNode.properties.bounds.x, documentNode.properties.bounds.y), rotateMatrix(documentNode.properties.transform.rotation * Math.PI / 180));
    const absolute = parent ? multiplyMatrix(parent.absoluteTransform, local) : local;
    const bounds = transformRect(absolute, { x: 0, y: 0, width: documentNode.properties.bounds.width, height: documentNode.properties.bounds.height });
    const fill = documentNode.properties.fills[0];
    const stroke = documentNode.properties.strokes[0];
    const strokePaint = stroke?.paints[0];
    const ownClipPath = documentNode.properties.clipContent ? pathForNode('FRAME', documentNode.properties) : undefined;
    const renderNode: RenderNode = {
      id,
      transform: absolute,
      bounds,
      path: pathForNode(documentNode.type, documentNode.properties),
      fills: fill ? documentNode.properties.fills.map((paint: any) => ({ color: colorFromPaint(paint, [0, 0, 0, 1]), opacity: paint.opacity, blendMode: paint.blendMode })) : [],
      stroke: stroke ? { paint: { color: colorFromPaint(strokePaint, [0, 0, 0, 1]), opacity: strokePaint?.opacity, blendMode: strokePaint?.blendMode }, width: stroke.weight } : undefined,
      opacity: documentNode.properties.opacity,
      clipPath: ownClipPath ?? inheritedClip?.path,
      clipTransform: ownClipPath ? undefined : inheritedClip?.transform,
      text: documentNode.properties.characters ? { content: documentNode.properties.characters, fontFamily: documentNode.properties.textStyle.fontFamily, fontSize: documentNode.properties.textStyle.fontSize } : undefined,
    };
    const previous = this.nodes.get(id);
    const subtreeDirty = inheritedDirty || this.dirtySubtrees.has(id);
    const children = this.store.getChildren(id);
    this.nodes.set(id, { id, parentId, absoluteTransform: absolute, bounds, renderNode, children });
    if (!previous || this.dirty.has(id) || subtreeDirty) upsert.push(renderNode);
    const childClip = ownClipPath ? { path: ownClipPath, transform: absolute } : inheritedClip;
    for (const child of children) this.updateSubtree(child, upsert, visited, subtreeDirty, childClip);
  }
}

export { identityMatrix };
export { pathForNode };
