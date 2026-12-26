import type { DocumentStore } from '@design-studio/document';

/** The part of a document that is needed to compare it with a PSD. */
export type DesignReader = Pick<DocumentStore, 'getNode' | 'getChildren' | 'getProperty'>;
type Read = NonNullable<ReturnType<DocumentStore['getNode']>>;

/**
 * Reads every layer of a document only once until it changes. Reading is slow, and the design file
 * of a large PSD is compared again after each change.
 */
export class NodeMemory implements DesignReader {
  private readonly nodes = new Map<string, Read>();
  private readonly stopListening: () => void;

  constructor(private readonly store: DocumentStore) {
    this.stopListening = store.onChange(({ nodeId, key }) => {
      if (key === 'reset' || nodeId === '*') this.nodes.clear();
      else this.nodes.delete(nodeId);
    });
  }

  dispose(): void {
    this.stopListening();
  }

  /** What comes back is shared, so nobody may change it. */
  getNode(id: string): Read | undefined {
    const known = this.nodes.get(id);
    // Nothing is told about layers that are deleted with something around them.
    if (known) return this.store.isDeleted(id) ? undefined : known;
    const node = this.store.getNode(id, false);
    if (node) this.nodes.set(id, node);
    return node;
  }

  getChildren(id?: string): string[] {
    return this.store.getChildren(id);
  }

  getProperty<T = unknown>(id: string, key: Parameters<DocumentStore['getProperty']>[1]) {
    return this.store.getProperty<T>(id, key);
  }
}
