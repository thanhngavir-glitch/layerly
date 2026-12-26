// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./external-shims.d.ts" />
import { z } from 'zod';

// Web pages that forbid `eval` would report an error when the library tries to compile its checks.
if ('document' in globalThis) z.config({ jitless: true });

export const CURRENT_SCHEMA_VERSION = 3;
export const nodeTypes = ['PAGE', 'FRAME', 'GROUP', 'SECTION', 'SLICE', 'RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'LINE', 'VECTOR', 'BOOLEAN_OPERATION', 'TEXT', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'STICKY'] as const;
export type NodeType = (typeof nodeTypes)[number];

const scalarSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const scalarRecordSchema = z.record(z.string(), scalarSchema).default({});
export const colorSchema = z.object({ r: z.number().min(0).max(1), g: z.number().min(0).max(1), b: z.number().min(0).max(1), a: z.number().min(0).max(1).default(1) });
export type Color = z.infer<typeof colorSchema>;
/**
 * How a picture fills its layer. `scale` is for tiles. `transform` is for cropping and leads from the
 * layer to the picture, both measured from 0 to 1.
 */
export const imageScaleModes = ['FILL', 'FIT', 'CROP', 'TILE'] as const;
export type ImageScaleMode = (typeof imageScaleModes)[number];
export const paintSchema = z.object({ type: z.enum(['SOLID', 'GRADIENT_LINEAR', 'GRADIENT_RADIAL', 'GRADIENT_ANGULAR', 'GRADIENT_DIAMOND', 'IMAGE', 'VIDEO']), color: colorSchema.optional(), opacity: z.number().min(0).max(1).default(1), blendMode: z.string().default('NORMAL'), visible: z.boolean().default(true), imageHash: z.string().optional(), scaleMode: z.enum(imageScaleModes).optional(), scale: z.number().positive().optional(), stops: z.array(z.object({ position: z.number(), color: colorSchema })).default([]), transform: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]).optional() });
export const strokeSchema = z.object({ paints: z.array(paintSchema).default([]), weight: z.number().min(0).default(1), align: z.enum(['INSIDE', 'CENTER', 'OUTSIDE']).default('CENTER'), cap: z.enum(['NONE', 'ROUND', 'SQUARE', 'ARROW_LINES', 'ARROW_EQUILATERAL']).default('NONE'), join: z.enum(['MITER', 'BEVEL', 'ROUND']).default('MITER'), dashPattern: z.array(z.number().min(0)).default([]) });
export const transformSchema = z.object({ matrix: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]).default([1, 0, 0, 1, 0, 0]), rotation: z.number().default(0), x: z.number().default(0), y: z.number().default(0) });
export const boundsSchema = z.object({ x: z.number().default(0), y: z.number().default(0), width: z.number().min(0).default(100), height: z.number().min(0).default(100) });
export const constraintsSchema = z.object({ horizontal: z.enum(['MIN', 'CENTER', 'MAX', 'STRETCH', 'SCALE']).default('MIN'), vertical: z.enum(['MIN', 'CENTER', 'MAX', 'STRETCH', 'SCALE']).default('MIN') });
export const gridSchema = z.object({ pattern: z.enum(['COLUMNS', 'ROWS', 'GRID']).default('GRID'), count: z.number().int().min(1).default(1), size: z.number().min(0).default(10), gutter: z.number().min(0).default(10), margin: z.number().min(0).default(0), color: colorSchema.default({ r: 0.2, g: 0.5, b: 1, a: 0.1 }), alignment: z.enum(['MIN', 'CENTER', 'MAX', 'STRETCH']).default('STRETCH') });
export const layoutSchema = z.object({ mode: z.enum(['NONE', 'HORIZONTAL', 'VERTICAL', 'GRID']).default('NONE'), gap: z.number().default(0), padding: z.object({ top: z.number().default(0), right: z.number().default(0), bottom: z.number().default(0), left: z.number().default(0) }).default({ top: 0, right: 0, bottom: 0, left: 0 }), wrap: z.boolean().default(false), primaryAxisSizing: z.enum(['FIXED', 'AUTO']).default('FIXED'), counterAxisSizing: z.enum(['FIXED', 'AUTO']).default('FIXED'), minWidth: z.number().optional(), maxWidth: z.number().optional(), minHeight: z.number().optional(), maxHeight: z.number().optional(), grid: gridSchema.optional(), gridColumns: z.number().int().min(1).default(1), gridRows: z.number().int().min(1).default(1), gridColumnGap: z.number().min(0).default(0), gridRowGap: z.number().min(0).default(0) });
export const effectsSchema = z.object({ type: z.enum(['DROP_SHADOW', 'INNER_SHADOW', 'LAYER_BLUR', 'BACKGROUND_BLUR', 'NOISE', 'TEXTURE']), color: colorSchema.optional(), radius: z.number().min(0).default(0), spread: z.number().default(0), offsetX: z.number().default(0), offsetY: z.number().default(0), opacity: z.number().min(0).max(1).default(1), visible: z.boolean().default(true) });
/** `lineHeight` is a multiple of the font size, `letterSpacing` a percentage of it. */
export const textStyleSchema = z.object({ fontFamily: z.string().default('Inter'), fontSize: z.number().positive().default(16), fontWeight: z.number().default(400), letterSpacing: z.number().default(0), lineHeight: z.number().default(1.2), textAlign: z.enum(['LEFT', 'CENTER', 'RIGHT', 'JUSTIFIED']).default('LEFT'), verticalAlign: z.enum(['TOP', 'CENTER', 'BOTTOM']).default('TOP'), paragraphSpacing: z.number().default(0), textCase: z.enum(['ORIGINAL', 'UPPER', 'LOWER', 'TITLE']).default('ORIGINAL'), textDecoration: z.enum(['NONE', 'UNDERLINE', 'STRIKETHROUGH']).default('NONE') });
/** What can differ between the characters of one text. Anything left out follows the layer. */
export const textRunStyleSchema = z.object({ fontFamily: z.string(), fontSize: z.number().positive(), fontWeight: z.number(), letterSpacing: z.number(), lineHeight: z.number(), fills: z.array(paintSchema) }).partial();
export type TextRunStyle = z.infer<typeof textRunStyleSchema>;
export const styledRangeSchema = z.object({ start: z.number().int().min(0), end: z.number().int().min(0), style: textRunStyleSchema });
export type StyledRange = z.infer<typeof styledRangeSchema>;
export const exportSettingSchema = z.object({ format: z.enum(['PNG', 'JPG', 'SVG', 'PDF']).default('PNG'), scale: z.number().min(0.5).max(4).default(1), suffix: z.string().default('') });
export type ExportSetting = z.infer<typeof exportSettingSchema>;
export const pathDataSchema = z.object({ commands: z.array(z.object({ command: z.enum(['M', 'L', 'C', 'Q', 'Z']), values: z.array(z.number()) })), windingRule: z.enum(['NONZERO', 'EVENODD']).default('NONZERO') });
export const vectorNetworkSchema = z.object({ vertices: z.array(z.object({ id: z.string(), x: z.number(), y: z.number(), mirroring: z.enum(['NONE', 'ANGLE', 'ANGLE_AND_LENGTH']).optional(), cornerRadius: z.number().min(0).optional() })).default([]), segments: z.array(z.object({ id: z.string(), start: z.string(), end: z.string(), tangentStart: z.object({ x: z.number(), y: z.number() }).default({ x: 0, y: 0 }), tangentEnd: z.object({ x: z.number(), y: z.number() }).default({ x: 0, y: 0 }) })).default([]), regions: z.array(z.object({ id: z.string(), windingRule: z.enum(['NONZERO', 'EVENODD']).default('NONZERO'), loops: z.array(z.array(z.string())).default([]), filled: z.boolean().default(true) })).default([]) });
export type VectorNetwork = z.infer<typeof vectorNetworkSchema>;
export const reactionSchema = z.object({ trigger: z.enum(['ON_CLICK', 'ON_HOVER', 'ON_PRESS', 'ON_DRAG', 'AFTER_TIMEOUT', 'KEY_DOWN', 'MOUSE_ENTER', 'MOUSE_LEAVE']), action: z.enum(['NAVIGATE', 'OVERLAY', 'SCROLL_TO', 'BACK', 'CLOSE_OVERLAY', 'SWAP_STATE', 'URL', 'NONE']), transition: z.object({ type: z.enum(['INSTANT', 'DISSOLVE', 'SMART_ANIMATE', 'MOVE_IN', 'MOVE_OUT', 'PUSH', 'SLIDE_IN', 'SLIDE_OUT']).default('INSTANT'), easing: z.enum(['LINEAR', 'EASE_IN', 'EASE_OUT', 'EASE_IN_OUT']).default('EASE_IN_OUT'), durationMs: z.number().min(0).default(300) }).default({ type: 'INSTANT', easing: 'EASE_IN_OUT', durationMs: 300 }), destinationId: z.string().optional(), url: z.string().optional() });
export const componentPropertySchema = z.object({ type: z.enum(['BOOLEAN', 'TEXT', 'INSTANCE_SWAP', 'VARIANT']), name: z.string().default('Property'), defaultValue: scalarSchema.default(null), preferredValues: z.array(z.string()).default([]), description: z.string().default('') });
export type ComponentProperty = z.infer<typeof componentPropertySchema>;
/** Which component property decides about something of a layer inside of the component. */
export const propertyReferencesSchema = z.object({ visible: z.string(), characters: z.string(), componentRef: z.string() }).partial();
export type PropertyReferences = z.infer<typeof propertyReferencesSchema>;
export const annotationSchema = z.object({ id: z.string(), type: z.enum(['COMMENT', 'MEASURE', 'NOTE', 'WARNING']), text: z.string().default(''), authorId: z.string().optional(), createdAt: z.string().optional(), data: scalarRecordSchema });
export const styleDefinitionSchema = z.object({ id: z.string(), key: z.string(), name: z.string(), type: z.enum(['PAINT', 'TEXT', 'EFFECT', 'GRID']), value: scalarRecordSchema });
export const variableValueSchema = z.object({ value: scalarSchema, aliasOf: z.string().optional() });
export const variableSchema = z.object({ id: z.string(), key: z.string(), name: z.string(), type: z.enum(['BOOLEAN', 'COLOR', 'FLOAT', 'STRING', 'INT']), scope: z.array(z.enum(['ALL_SCOPES', 'CORNER_RADIUS', 'GAP', 'OPACITY', 'SIZE', 'STROKE_COLOR', 'FILL_COLOR', 'TEXT_CONTENT', 'FONT_FAMILY', 'FONT_SIZE'])).default(['ALL_SCOPES']), valuesByMode: z.record(z.string(), variableValueSchema).default({}) });
export const variableCollectionSchema = z.object({ id: z.string(), key: z.string(), name: z.string(), modes: z.array(z.object({ id: z.string(), name: z.string() })).default([{ id: 'default', name: 'Default' }]), variables: z.record(z.string(), variableSchema).default({}) });
export const libraryImportSchema = z.object({ key: z.string(), fileId: z.string(), libraryKey: z.string(), version: z.string(), name: z.string(), type: z.enum(['COMPONENT', 'STYLE', 'VARIABLE']), localId: z.string().optional() });

/**
 * Says that the picture of a layer shows a layer of a PSD. `id` is the number that Photoshop gave to
 * it, `from` the version, and `box` where the picture was in it. `texts` are the words it shows.
 */
export const psdLayerSchema = z.object({ id: z.number().int(), from: z.string(), box: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }), texts: z.record(z.string(), z.string()).optional() });
export type PsdLayerLink = z.infer<typeof psdLayerSchema>;

export const nodePropertiesSchema = z.object({
  name: z.string().default('Untitled'), visible: z.boolean().default(true), locked: z.boolean().default(false), opacity: z.number().min(0).max(1).default(1), blendMode: z.string().default('PASS_THROUGH'),
  bounds: boundsSchema.default({ x: 0, y: 0, width: 100, height: 100 }), transform: transformSchema.default({ matrix: [1, 0, 0, 1, 0, 0], rotation: 0, x: 0, y: 0 }), constraints: constraintsSchema.default({ horizontal: 'MIN', vertical: 'MIN' }),
  fills: z.array(paintSchema).default([]), strokes: z.array(strokeSchema).default([]), effects: z.array(effectsSchema).default([]), lockAspectRatio: z.boolean().optional(), cornerRadius: z.number().min(0).default(0), cornerRadii: z.tuple([z.number(), z.number(), z.number(), z.number()]).default([0, 0, 0, 0]), clipContent: z.boolean().default(false),
  path: pathDataSchema.optional(), vectorNetwork: vectorNetworkSchema.optional(), points: z.array(z.object({ x: z.number(), y: z.number() })).default([]), sides: z.number().int().min(3).default(5), innerRadiusRatio: z.number().min(0).max(1).default(0.5), strokeCap: z.string().default('NONE'),
  characters: z.string().default(''), styledRanges: z.array(styledRangeSchema).default([]), textStyle: textStyleSchema.default({ fontFamily: 'Inter', fontSize: 16, fontWeight: 400, letterSpacing: 0, lineHeight: 1.2, textAlign: 'LEFT', verticalAlign: 'TOP', paragraphSpacing: 0, textCase: 'ORIGINAL', textDecoration: 'NONE' }), textAutoResize: z.enum(['NONE', 'WIDTH_AND_HEIGHT', 'HEIGHT']).default('NONE'), hyperlink: z.string().optional(),
  layout: layoutSchema.default({ mode: 'NONE', gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, wrap: false, primaryAxisSizing: 'FIXED', counterAxisSizing: 'FIXED', gridColumns: 1, gridRows: 1, gridColumnGap: 0, gridRowGap: 0 }), layoutAlign: z.enum(['INHERIT', 'STRETCH', 'IN_GRID']).default('INHERIT'), layoutGrow: z.number().default(0), layoutPositioning: z.enum(['AUTO', 'ABSOLUTE']).default('AUTO'),
  componentKey: z.string().optional(), componentRef: z.string().optional(), componentProperties: z.record(z.string(), componentPropertySchema).default({}), overrides: z.record(z.string(), z.json()).default({}), variantProperties: z.record(z.string(), z.string()).default({}), propertyReferences: propertyReferencesSchema.optional(), removedFrom: z.string().optional(), booleanOperation: z.enum(['UNION', 'SUBTRACT', 'INTERSECT', 'EXCLUDE']).optional(), maskType: z.enum(['ALPHA', 'VECTOR', 'LUMINANCE']).optional(),
  exportSettings: z.array(exportSettingSchema).default([]), psdLayer: psdLayerSchema.optional(),
  reactions: z.array(reactionSchema).default([]), annotations: z.array(annotationSchema).default([]), imageHash: z.string().optional(), videoHash: z.string().optional(), variableBindings: z.record(z.string(), z.string()).default({}), stickyColor: colorSchema.default({ r: 1, g: 0.85, b: 0.3, a: 1 }),
});
export type NodeProperties = z.infer<typeof nodePropertiesSchema>;
/** What may be written: everything that has a default can be left out. */
export type NodeInput = z.input<typeof nodePropertiesSchema>;
/** A layer with everything inside it, back to front, before it is part of a document. */
export type NodeTree = { type: NodeType; properties: NodeInput; children?: NodeTree[] };
export const nodeTreeSchema: z.ZodType<NodeTree, NodeTree> = z.object({ type: z.enum(nodeTypes).exclude(['PAGE']), properties: nodePropertiesSchema, get children() { return z.array(nodeTreeSchema).optional(); } });
export type Paint = z.infer<typeof paintSchema>;
export type Stroke = z.infer<typeof strokeSchema>;
export const documentSchema = z.object({ schemaVersion: z.number().int().positive(), colorProfile: z.enum(['srgb', 'display-p3']).default('srgb'), meta: scalarRecordSchema, styles: z.record(z.string(), styleDefinitionSchema).default({}), variables: z.record(z.string(), variableCollectionSchema).default({}), libraryImports: z.record(z.string(), libraryImportSchema).default({}), nodes: z.array(z.object({ id: z.string(), type: z.enum(nodeTypes), parentId: z.string().nullable(), properties: nodePropertiesSchema })).default([]) });
export type DocumentJSON = z.infer<typeof documentSchema>;
export const defaultNodeProperties = (): NodeProperties => nodePropertiesSchema.parse({});
export const defaultDocument = (): DocumentJSON => documentSchema.parse({ schemaVersion: CURRENT_SCHEMA_VERSION, meta: {} });

function migrateNodeProperties(value: unknown): Record<string, unknown> {
  const raw = value && typeof value === 'object' ? { ...(value as Record<string, unknown>) } : {};
  if (!Array.isArray(raw.reactions)) raw.reactions = [];
  if (!Array.isArray(raw.annotations)) raw.annotations = [];
  if (!raw.layout || typeof raw.layout !== 'object') raw.layout = {};
  if (!raw.componentProperties || typeof raw.componentProperties !== 'object') raw.componentProperties = {};
  return raw;
}

export function migrateDocument(input: unknown): DocumentJSON {
  const raw = input && typeof input === 'object' ? { ...(input as Record<string, unknown>) } : {};
  const version = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 0;
  const nodes = Array.isArray(raw.nodes) ? raw.nodes.map((node) => (node && typeof node === 'object' ? { ...(node as Record<string, unknown>), properties: migrateNodeProperties((node as Record<string, unknown>).properties) } : node)) : [];
  const migrated = { ...raw, schemaVersion: CURRENT_SCHEMA_VERSION, colorProfile: raw.colorProfile ?? 'srgb', meta: raw.meta && typeof raw.meta === 'object' ? raw.meta : {}, styles: raw.styles && typeof raw.styles === 'object' ? raw.styles : {}, variables: raw.variables && typeof raw.variables === 'object' ? raw.variables : {}, libraryImports: raw.libraryImports && typeof raw.libraryImports === 'object' ? raw.libraryImports : {}, nodes };
  if (version < CURRENT_SCHEMA_VERSION) return documentSchema.parse(migrated);
  return documentSchema.parse(migrated);
}
