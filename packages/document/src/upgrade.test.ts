import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CURRENT_SCHEMA_VERSION, migrateDocument, type DocumentJSON } from './schema.js';
import { DocumentStore } from './store.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

describe('opening a document written by the previous version', () => {
  const before = JSON.parse(fixture('document-v2.json').toString()) as DocumentJSON;

  it('keeps every layer and every value', () => {
    const store = DocumentStore.fromSnapshot(fixture('document-v2.loro'), 5);
    const after = store.toJSON();
    expect(after.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(after.nodes).toHaveLength(before.nodes.length);
    for (const old of before.nodes) {
      const node = after.nodes.find(({ id }) => id === old.id);
      expect(node).toMatchObject({ type: old.type, parentId: old.parentId, properties: old.properties });
      expect(node?.properties).toMatchObject({ styledRanges: [], exportSettings: [] });
    }
  });

  it('upgrades the exported form too', () => {
    const after = migrateDocument(before);
    expect(after.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(after.nodes.map(({ properties }) => properties.name)).toEqual(before.nodes.map(({ properties }) => properties.name));
  });

  it('can be edited with the new fields', () => {
    const store = DocumentStore.fromSnapshot(fixture('document-v2.loro'), 5);
    const id = before.nodes.find(({ type }) => type === 'RECTANGLE')!.id;
    store.transact('edit', () => {
      store.setProperty(id, 'exportSettings', [{ format: 'SVG', scale: 1, suffix: '' }]);
      store.setProperty(id, 'fills', [{ type: 'IMAGE', imageHash: 'a'.repeat(64), scaleMode: 'TILE', scale: 0.5 }]);
    });
    const { exportSettings, fills } = store.getNode(id)!.properties;
    expect(exportSettings[0]?.format).toBe('SVG');
    expect(fills[0]).toMatchObject({ scaleMode: 'TILE', scale: 0.5, opacity: 1 });
  });

  it('has nothing to upgrade for instances: what they need is only added', () => {
    const store = DocumentStore.fromSnapshot(fixture('document-v2.loro'), 5);
    const id = before.nodes.find(({ type }) => type === 'FRAME')!.id;
    expect(store.getNode(id)!.properties).not.toHaveProperty('propertyReferences');
    let instance = '';
    store.transact('edit', () => {
      store.setType(id, 'COMPONENT');
      instance = store.createNode('INSTANCE', undefined, { componentRef: id });
      store.setEntry(instance, 'overrides', `${id}:fills`, [{ type: 'SOLID', opacity: 0.5 }]);
    });
    expect(store.toJSON().schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    const node = store.toJSON().nodes.find((item) => item.id === instance);
    expect(node?.properties.overrides).toEqual({
      [`${id}:fills`]: [{ type: 'SOLID', opacity: 0.5 }],
    });
  });
});
