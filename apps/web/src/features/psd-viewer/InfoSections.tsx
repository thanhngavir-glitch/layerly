import { walkNodes, warningText, type PsdNode, type Rect } from '@design-studio/psd-io';
import { useMemo, useRef } from 'react';
import { timeAgo } from '../../files/relative-time.js';
import { NumberField } from '../../ui/NumberField.js';
import { useSignal } from '../../ui/use-signal.js';
import { counted, formatBytes, type PsdFile } from '../psd-library/library.js';
import type { PsdViewer } from './viewer.js';

/** Facts about the file, while nothing is selected. */
export function FileSection({ file }: { file: PsdFile }) {
  const facts: [string, string][] = [
    ['Dimensions', file.width ? `${file.width} × ${file.height}` : '–'],
    ['Layers', file.layerCount === null ? '–' : file.layerCount.toLocaleString('en')],
    ['Groups', file.groupCount === null ? '–' : file.groupCount.toLocaleString('en')],
    ['Size', formatBytes(file.size)],
    ['Added', timeAgo(file.createdAt)],
  ];
  return (
    <section className="ps" aria-label="File">
      <div className="ps__head">
        <span className="ps__title">File</span>
      </div>
      <dl className="facts viewer-facts can-mark">
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Place and size of the selected part of the document. */
export function AreaSection({ viewer }: { viewer: PsdViewer }) {
  const area = useSignal(viewer.area);
  if (!area) return null;
  const { width, height } = viewer.bounds;
  const field = (key: keyof typeof area, lead: string, label: string, min: number, max: number) => (
    <NumberField
      label={label}
      lead={lead}
      value={area[key]}
      decimals={0}
      min={min}
      max={max}
      onCommit={(value) => viewer.setArea({ ...area, [key]: Math.round(value) })}
    />
  );
  return (
    <section className="ps" aria-label="Area">
      <div className="ps__head">
        <span className="ps__title">Area</span>
      </div>
      <div className="ps__row ps__row--2">
        {field('x', 'X', 'X position', 0, width - 1)}
        {field('y', 'Y', 'Y position', 0, height - 1)}
      </div>
      <div className="ps__row ps__row--2">
        {field('width', 'W', 'Width', 1, width - area.x)}
        {field('height', 'H', 'Height', 1, height - area.y)}
      </div>
    </section>
  );
}

/** Place and size of what is selected. It can be moved, also when it is locked in the file. */
export function PositionSection({ viewer }: { viewer: PsdViewer }) {
  const { arrangement } = viewer;
  const { ids } = useSignal(viewer.selection);
  useSignal(arrangement.nodes);
  useSignal(arrangement.changes);
  const scrubbed = useRef<Rect>(undefined);
  const frame = ids.size > 0 ? viewer.selectedFrame() : undefined;
  if (!frame) return null;
  const place = (axis: 'x' | 'y', label: string) => (
    <NumberField
      label={label}
      lead={axis.toUpperCase()}
      value={frame[axis]}
      decimals={0}
      onCommit={(value) => {
        const by = { x: 0, y: 0, [axis]: Math.round(value) - (scrubbed.current ?? frame)[axis] };
        if (scrubbed.current) arrangement.dragBy(by);
        else arrangement.move(ids, by, `${axis} ${[...ids].join()}`);
      }}
      onScrubStart={() => {
        scrubbed.current = frame;
        arrangement.startDrag(ids);
      }}
      onScrubEnd={() => {
        scrubbed.current = undefined;
        arrangement.endDrag();
      }}
    />
  );
  const size = (lead: string, label: string, value: number) => (
    <NumberField label={label} lead={lead} value={value} disabled onCommit={() => {}} />
  );
  return (
    <section className="ps" aria-label="Position">
      <div className="ps__head">
        <span className="ps__title">Position</span>
      </div>
      <div className="ps__row ps__row--2">
        {place('x', 'X position')}
        {place('y', 'Y position')}
      </div>
      <div className="ps__row ps__row--2">
        {size('W', 'Width', frame.width)}
        {size('H', 'Height', frame.height)}
      </div>
    </section>
  );
}

/** What looks different here than in Photoshop, for the selection or for the whole file. */
export function WarningsSection({ viewer }: { viewer: PsdViewer }) {
  const { ids } = useSignal(viewer.selection);
  const { manifest } = viewer;
  const affected = useMemo(() => {
    const roots: readonly PsdNode[] =
      ids.size > 0
        ? [...ids].map((id) => viewer.node(id)).filter((node) => node !== undefined)
        : manifest.children;
    const found = new Map<number, PsdNode>();
    for (const { node } of walkNodes(roots)) if (node.warnings.length > 0) found.set(node.id, node);
    return [...found.values()];
  }, [viewer, ids]);
  const isApproximate = manifest.preview === 'approximate';
  const forFile = ids.size > 0 ? [] : manifest.warnings;
  if (affected.length === 0 && forFile.length === 0 && !isApproximate) return null;
  return (
    <section className="ps" aria-label="Differences from Photoshop">
      <div className="ps__head">
        <span className="ps__title">Differences from Photoshop</span>
      </div>
      {isApproximate && ids.size === 0 && (
        <p className="ps__hint">
          The file was saved without a picture of all layers, so the preview was put together here.
        </p>
      )}
      {forFile.map((warning) => (
        <p key={warning} className="ps__hint">
          {warningText(warning)}.
        </p>
      ))}
      {affected.length > 0 && (
        <p className="ps__hint">
          {counted(affected.length, 'layer')} will not look or export exactly as in Photoshop:
        </p>
      )}
      <ul className="viewer-warnings">
        {affected.map((node) => (
          <li key={node.id}>
            <button type="button" onClick={() => viewer.select([node.id])}>
              <span className="name">{node.name}</span>
              {node.warnings.map((warning) => (
                <small key={warning}>{warningText(warning)}</small>
              ))}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
