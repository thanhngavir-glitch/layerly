import type { OverlayPalette } from '@design-studio/editor-engine';
import { PEER_COLORS } from '@design-studio/editor-engine';
import type { Rgba } from '@design-studio/renderer-api';

/** Reads the colours of the canvas overlay from the theme. */
export function readPalette(): OverlayPalette {
  const probe = document.createElement('span');
  probe.hidden = true;
  document.body.append(probe);
  const read = (token: string): Rgba => {
    probe.style.color = `var(${token})`;
    const parts = getComputedStyle(probe).color.match(/[\d.]+/g)!.map(Number);
    return [parts[0]! / 255, parts[1]! / 255, parts[2]! / 255, parts[3] ?? 1];
  };
  const palette: OverlayPalette = {
    selection: read('--sel'),
    badge: read('--sel-badge'),
    onBadge: read('--sel-on'),
    component: read('--component-line'),
    componentBadge: read('--component-badge'),
    componentLabel: read('--component'),
    frameLabel: read('--frame-label'),
    sectionLabel: read('--text'),
    sectionLabelBackground: read('--bg-pressed'),
    peers: Array.from({ length: PEER_COLORS }, (_, index) => read(`--mp-${index + 1}`)),
    onPeer: read('--mp-on'),
  };
  probe.remove();
  return palette;
}
