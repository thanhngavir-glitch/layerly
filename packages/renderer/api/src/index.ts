import type { Matrix, PathData, Rect } from '@design-studio/geometry';
export type ColorSpace = 'srgb'|'display-p3';
export type Viewport = { x:number; y:number; zoom:number; width:number; height:number };
export type Paint = { color:[number,number,number,number]; opacity?:number; blendMode?:string };
export type RenderNode = { id:string; path?:PathData; fills?:Paint[]; stroke?:{paint:Paint; width:number}; transform:Matrix; bounds:Rect; opacity?:number; clipId?:string; clipPath?:PathData; clipTransform?:Matrix; cacheKey?:string; text?:{content:string; fontFamily:string; fontSize:number} };
export type SceneDiff = { upsert:RenderNode[]; remove:string[] };
export type OverlayItem = { kind:'selection'|'handle'|'guide'|'ruler'|'cursor'|'comment'; bounds?:Rect; color?:[number,number,number,number]; label?:string };
export type SnapshotRequest = { width:number; height:number; format?:'png'|'jpeg'; scale?:number };
export type FrameStats = { frameMs:number; visibleNodes:number; culledNodes:number };
export interface Renderer { init(target:HTMLCanvasElement|OffscreenCanvas,opts:{colorSpace:ColorSpace}):Promise<void>; applySceneDiff(diff:SceneDiff):void; setViewport(v:Viewport):void; setOverlay(items:OverlayItem[]):void; render():FrameStats; snapshot(req:SnapshotRequest):Promise<Uint8Array>; dispose():void; }
export interface GeometryKernel { boolean(paths:PathData[],op:'UNION'|'SUBTRACT'|'INTERSECT'|'EXCLUDE'):PathData; strokeToPath(path:PathData,stroke:{width:number}):PathData; simplify(path:PathData):PathData; }
export interface TextShaper { layout(text:string,width?:number):TextLayout; glyphOutlines(layout:TextLayout):PathData[]; missingCodepoints(text:string):number[]; }
export type TextLayout = { text:string; width:number; height:number; lines:string[]; glyphs: { codepoint:number;x:number;y:number;advance:number }[] };
