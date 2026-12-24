import type { ExportSetting } from '@design-studio/document';
import type { SceneNode } from '@design-studio/scene';
import { useState } from 'react';
import { Icon } from '../../ui/Icon.js';
import { toggleMenu } from '../../ui/Menu.js';
import { useSignal } from '../../ui/use-signal.js';
import type { EditorSession } from '../session.js';
import { changeSetting, DEFAULT_SETTING, isScaled, jobsFor, nextSetting, runExport, SCALES } from './export-jobs.js';
import { ExportPreview } from './ExportPreview.js';

const FORMATS: ExportSetting['format'][] = ['PNG', 'JPG', 'SVG', 'PDF'];
const PREVIEW_SIZE = 206;

/** The files that the selected layers are exported to. The settings are part of the document. */
export function ExportSection({
  session,
  nodes,
  settings,
}: {
  session: EditorSession;
  nodes: SceneNode[];
  /** Undefined when the layers have different settings. */
  settings: ExportSetting[] | undefined;
}) {
  const { controller } = session;
  const isBusy = useSignal(session.exporting);
  const [hasPreview, setPreview] = useState(false);
  const ids = nodes.map(({ id }) => id);
  const set = (exportSettings: ExportSetting[]) =>
    controller.commands.edit(ids, () => ({ exportSettings }));
  const add = () => set(settings ? [...settings, nextSetting(settings)] : [DEFAULT_SETTING]);
  const isEmpty = settings?.length === 0;
  const name = nodes.length === 1 ? nodes[0]!.name : `${nodes.length} layers`;
  return (
    <section className={`ps${isEmpty ? ' is-empty' : ''}`} aria-label="Export">
      <div className="ps__head" onClick={() => isEmpty && add()}>
        <span className="ps__title">Export</span>
        <button
          className="icon-btn"
          type="button"
          aria-label="Add export setting"
          data-tip="Add export setting"
          onClick={(event) => {
            event.stopPropagation();
            add();
          }}
        >
          <Icon name="plus" />
        </button>
      </div>
      {!settings && <p className="ps__hint">Click + to replace mixed content</p>}
      {settings?.map((setting, index) => (
        <SettingRow
          key={index}
          setting={setting}
          onChange={(change) =>
            set(settings.map((each, at) => (at === index ? changeSetting(each, change) : each)))
          }
          onRemove={() => set(settings.filter((_, at) => at !== index))}
        />
      ))}
      {!isEmpty && (
        <>
          <button
            className="btn btn--secondary panel-btn"
            type="button"
            disabled={isBusy}
            onClick={() => void runExport(session, jobsFor(controller, ids))}
          >
            {isBusy ? 'Exporting…' : `Export ${name}`}
          </button>
          {nodes.length === 1 && (
            <button
              className="export-toggle"
              type="button"
              aria-expanded={hasPreview}
              onClick={() => setPreview(!hasPreview)}
            >
              <Icon name={hasPreview ? 'chevron-down' : 'chevron-right'} />
              Preview
            </button>
          )}
          {nodes.length === 1 && hasPreview && (
            <ExportPreview
              session={session}
              nodeId={ids[0]!}
              size={PREVIEW_SIZE}
              isOpaque={settings?.[0]?.format === 'JPG'}
            />
          )}
        </>
      )}
    </section>
  );
}

function SettingRow({
  setting,
  onChange,
  onRemove,
}: {
  setting: ExportSetting;
  onChange: (change: Partial<ExportSetting>) => void;
  onRemove: () => void;
}) {
  const { format, scale, suffix } = setting;
  const [draft, setDraft] = useState<string>();
  const keep = () => {
    if (draft !== undefined && draft !== suffix) onChange({ suffix: draft });
    setDraft(undefined);
  };
  return (
    <div className="export-row export-row--suffix">
      <button
        className="select"
        type="button"
        aria-label={`Export size: ${isScaled(setting) ? scale : 1}x`}
        aria-haspopup="menu"
        aria-expanded="false"
        disabled={!isScaled(setting)}
        onClick={(event) =>
          toggleMenu(
            event.currentTarget,
            SCALES.map((each) => ({
              label: `${each}x`,
              checked: each === scale,
              run: () => onChange({ scale: each }),
            })),
          )
        }
      >
        <span>{isScaled(setting) ? scale : 1}x</span>
        <Icon name="chevron-down" />
      </button>
      <label className="field field--text" data-tip="Suffix of the file name">
        <input
          aria-label="Export suffix"
          placeholder="Suffix"
          maxLength={40}
          autoComplete="off"
          spellCheck={false}
          value={draft ?? suffix}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={keep}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') setDraft(undefined);
            const input = event.currentTarget;
            if (event.key === 'Enter' || event.key === 'Escape')
              requestAnimationFrame(() => input.blur());
          }}
        />
      </label>
      <button
        className="select"
        type="button"
        aria-label={`Export format: ${format}`}
        aria-haspopup="menu"
        aria-expanded="false"
        onClick={(event) =>
          toggleMenu(
            event.currentTarget,
            FORMATS.map((each) => ({
              label: each,
              checked: each === format,
              run: () => onChange({ format: each }),
            })),
          )
        }
      >
        <span>{format}</span>
        <Icon name="chevron-down" />
      </button>
      <button className="icon-btn" type="button" aria-label="Remove export" onClick={onRemove}>
        <Icon name="minus" />
      </button>
    </div>
  );
}
