import { Signal } from '@design-studio/editor-engine';
import { useSignal } from '../../ui/use-signal.js';
import { describeLink, type Description } from './describe-link.js';
import type { FolderLink, Link, LinkState } from './link.js';
import { sync } from './sync.js';

const NO_LINKS = new Signal<readonly Link[]>([]);
const NO_FOLDERS = new Signal<readonly FolderLink[]>([]);
const NO_STATES = new Signal<ReadonlyMap<string, LinkState>>(new Map());

export type LinkView = { link: Link; description: Description };

/** The linked files of this computer and how each of them is doing. */
export function useLinks(): LinkView[] {
  const engine = useSignal(sync)?.engine;
  const links = useSignal(engine?.links ?? NO_LINKS);
  const states = useSignal(engine?.states ?? NO_STATES);
  return links.map((link) => ({ link, description: describeLink(link, states.get(link.id)) }));
}
export const useLinkedFolders = () => useSignal(useSignal(sync)?.engine.folders ?? NO_FOLDERS);
export const useLink = (psdId: string): LinkView | undefined =>
  useLinks().find(({ link }) => link.psdId === psdId);
