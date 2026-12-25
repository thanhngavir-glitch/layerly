import { useState, type ReactNode } from 'react';
import { parseHex, toHex } from '../color.js';
import { Icon } from '../Icon.js';
import { toggleMenu } from '../Menu.js';
import { NumberField } from '../NumberField.js';
import {
  addSetting,
  changeSetting,
  EXPORT_SCALES,
  FORMAT_NAMES,
  type ExportFormat,
  type ExportSetting,
} from './settings.js';
import './export-settings.css';

/** The Export section of a panel: one row for each picture to make. */
export function ExportSettings({
  settings,
  onChange,
  formats,
  children,
}: {
  settings: readonly ExportSetting[];
  onChange: (settings: ExportSetting[]) => void;
  /** Only what this browser can write. */
  formats: readonly ExportFormat[];
  /** Options for all rows and the button. Not shown while there are no rows. */
  children?: ReactNode;
}) {
  return (
    <section className={`ps${settings.length ? '' : ' is-empty'}`} aria-label="Export">
      <div className="ps__head">
        <span className="ps__title">Export</span>
        <button
          className="icon-btn"
          type="button"
          aria-label="Add export setting"
          data-tip="Add export setting"
          onClick={() => onChange(addSetting(settings))}
        >
          <Icon name="plus" />
        </button>
      </div>
      {settings.map((setting, index) => (
        <SettingRow
          key={setting.id}
          setting={setting}
          label={`Export setting ${index + 1}`}
          formats={formats}
          onChange={(change) => onChange(changeSetting(settings, setting.id, change))}
          onRemove={() => onChange(settings.filter(({ id }) => id !== setting.id))}
        />
      ))}
      {settings.length > 0 && children}
    </section>
  );
}

function SettingRow({
  setting,
  label,
  formats,
  onChange,
  onRemove,
}: {
  setting: ExportSetting;
  label: string;
  formats: readonly ExportFormat[];
  onChange: (change: Partial<ExportSetting>) => void;
  onRemove: () => void;
}) {
  const { scale, format, suffix, background, quality } = setting;
  const select = <T,>(
    name: string,
    value: T,
    choices: readonly T[],
    textOf: (choice: T) => string,
    choose: (choice: T) => void,
  ) => (
    <button
      className="select"
      type="button"
      aria-haspopup="menu"
      aria-expanded="false"
      aria-label={`${name}: ${textOf(value)}`}
      onClick={(event) =>
        toggleMenu(
          event.currentTarget,
          choices.map((choice) => ({
            label: textOf(choice),
            checked: choice === value,
            run: () => choose(choice),
          })),
          { compact: true },
        )
      }
    >
      <span>{textOf(value)}</span>
      <Icon name="chevron-down" />
    </button>
  );
  return (
    <div className="export-setting" role="group" aria-label={label}>
      <div className="export-row">
        {select(
          'Size',
          scale,
          EXPORT_SCALES,
          (choice) => `${choice}x`,
          (choice) => onChange({ scale: choice }),
        )}
        {select(
          'Format',
          format,
          formats,
          (choice) => FORMAT_NAMES[choice],
          (choice) => onChange({ format: choice }),
        )}
        <button
          className="icon-btn"
          type="button"
          aria-label={`Remove ${label.toLowerCase()}`}
          data-tip="Remove"
          onClick={onRemove}
        >
          <Icon name="minus" />
        </button>
      </div>
      <div className="ps__row ps__row--2">
        <label className="field field--text">
          <input
            aria-label="Suffix"
            placeholder="Suffix"
            value={suffix}
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => onChange({ suffix: event.target.value })}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
        </label>
        {format !== 'png' && (
          <NumberField
            label="Quality"
            lead="Q"
            value={quality}
            suffix="%"
            min={1}
            max={100}
            decimals={0}
            onCommit={(next) => onChange({ quality: Math.round(next) })}
          />
        )}
      </div>
      {format === 'jpg' && (
        <div className="ps__row ps__row--1">
          <ColorField
            label="Background color"
            value={background}
            onChange={(color) => onChange({ background: color })}
          />
        </div>
      )}
    </div>
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (color: string) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const finish = () => {
    const color = draft === undefined ? undefined : parseHex(draft);
    if (color) onChange(`#${toHex(color)}`.toLowerCase());
    setDraft(undefined);
  };
  return (
    <div className="paint" data-tip={label}>
      <input
        className="color-well"
        type="color"
        aria-label={`Pick the ${label.toLowerCase()}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <input
        aria-label={label}
        value={draft ?? value.slice(1)}
        maxLength={7}
        autoComplete="off"
        spellCheck={false}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={finish}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') setDraft(undefined);
        }}
      />
    </div>
  );
}
