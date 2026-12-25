import type { EditorSettings } from '@design-studio/editor-engine';
import { loadCanvasKit } from '@design-studio/renderer-canvaskit';
import { useEffect, useState, type ReactNode } from 'react';
import { Dialog } from '../ui/Dialog.js';
import { setTheme, themeChoice, type ThemeChoice } from '../ui/theme.js';
import { useSignal } from '../ui/use-signal.js';
import type { EditorSession } from './session.js';

type DialogProps = { session: EditorSession; onClose: () => void };

function Choice<T extends string>({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint?: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="setting" role="group" aria-label={label}>
      <span className="setting__label">
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <div className="seg">
        {options.map(([option, text]) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === value}
            onClick={() => onChange(option)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="setting">
      <span className="setting__label">{label}</span>
      <input
        className="switch"
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

export function PreferencesDialog({ session, onClose }: DialogProps) {
  const { controller } = session;
  const { store } = controller;
  const settings = useSignal(controller.settings);
  const choice = useSignal(themeChoice);
  const [profile, setProfile] = useState(store.colorProfile);
  const toggle = (key: 'keepTool' | 'wheelZooms' | 'invertZoom' | 'showCursors', label: string) => (
    <Switch
      label={label}
      checked={settings[key]}
      onChange={(checked) => controller.changeSettings({ [key]: checked })}
    />
  );
  return (
    <Dialog title="Preferences" onClose={onClose}>
      <Choice<ThemeChoice>
        label="Theme"
        value={choice}
        options={[
          ['dark', 'Dark'],
          ['light', 'Light'],
          ['system', 'System'],
        ]}
        onChange={setTheme}
      />
      <Choice<EditorSettings['keyboardLayout']>
        label="Keyboard layout"
        hint="Which key a shortcut listens to"
        value={settings.keyboardLayout}
        options={[
          ['character', 'Typed character'],
          ['position', 'US key position'],
        ]}
        onChange={(keyboardLayout) => controller.changeSettings({ keyboardLayout })}
      />
      <Choice
        label="Color profile"
        hint="For everyone in this file"
        value={profile}
        options={[
          ['srgb', 'sRGB'],
          ['display-p3', 'Display P3'],
        ]}
        onChange={(next) => {
          store.setColorProfile(next);
          setProfile(next);
        }}
      />
      {toggle('keepTool', 'Keep tool selected after use')}
      {toggle('wheelZooms', 'Zoom with the scroll wheel')}
      {toggle('invertZoom', 'Invert zoom direction')}
      {toggle('showCursors', 'Show multiplayer cursors')}
    </Dialog>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function MemoryDialog({ session, onClose }: DialogProps) {
  const { controller } = session;
  const { store } = controller;
  const [rows, setRows] = useState<[string, ReactNode][]>([]);
  useEffect(() => {
    let isActive = true;
    const measure = async () => {
      const canvasKit = (await loadCanvasKit()) as { HEAPU8?: Uint8Array };
      const heap = (performance as { memory?: { usedJSHeapSize: number } }).memory;
      if (!isActive) return;
      const layers = store.getNodeIds().length - controller.commands.pages().length;
      const drawn = controller.scene
        .getRenderTree()
        .reduce((sum, { content }) => sum + (content?.length ?? 1), 0);
      setRows([
        ['Layers in this file', layers.toLocaleString('en')],
        ['Layers drawn on this page', drawn.toLocaleString('en')],
        ['Document', formatBytes(store.snapshot().byteLength)],
        ...(canvasKit.HEAPU8
          ? [['Canvas engine', formatBytes(canvasKit.HEAPU8.byteLength)] as [string, ReactNode]]
          : []),
        ...(heap ? [['App', formatBytes(heap.usedJSHeapSize)] as [string, ReactNode]] : []),
      ]);
    };
    void measure();
    return () => {
      isActive = false;
    };
  }, [session]);
  return (
    <Dialog title="Memory usage" onClose={onClose}>
      <dl className="facts">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
