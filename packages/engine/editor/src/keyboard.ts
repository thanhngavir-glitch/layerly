export type KeyInput = {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
};
/** `character` follows what the keyboard types, `position` where the key sits on a US keyboard. */
export type KeyboardLayout = 'character' | 'position';

type Combination = { mod: boolean; ctrl: boolean; shift: boolean; alt: boolean; key: string };

const NAMED: Record<string, string> = {
  '⌫': 'backspace',
  Enter: 'enter',
  Tab: 'tab',
  Esc: 'escape',
  Home: 'home',
  End: 'end',
  'Page Up': 'pageup',
  'Page Down': 'pagedown',
  '↑': 'arrowup',
  '↓': 'arrowdown',
  '–': '-',
  '+': '=',
  '?': '/',
};
/** The unshifted character on a US keyboard, by physical key. */
const BY_POSITION: Record<string, string> = {
  Slash: '/',
  Minus: '-',
  Equal: '=',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Quote: "'",
};
const BY_CHARACTER: Record<string, string> = { '?': '/', '+': '=', _: '-', '|': '\\', delete: 'backspace' };

export function isMac(): boolean {
  return typeof navigator !== 'undefined' && /mac|iphone|ipad|darwin/i.test(navigator.platform ?? '');
}

function parse(keys: string): Combination {
  const [, modifiers, key] = /^([⌘⇧⌥⌃]*)(.+)$/su.exec(keys)!;
  return {
    mod: modifiers!.includes('⌘'),
    ctrl: modifiers!.includes('⌃'),
    shift: modifiers!.includes('⇧'),
    alt: modifiers!.includes('⌥'),
    key: NAMED[key!] ?? key!.toLowerCase(),
  };
}

function atPosition(code = ''): string | undefined {
  return /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase() ?? /^Digit(\d)$/.exec(code)?.[1] ?? BY_POSITION[code];
}

/** The key without the effect of Shift and Option, which type other characters. */
function plainKey(event: KeyInput, layout: KeyboardLayout): string {
  const typed = event.key.toLowerCase();
  const position = atPosition(event.code);
  if (!position) return BY_CHARACTER[typed] ?? typed;
  const isLetter = /^[a-z]$/.test(typed);
  const isPlain = isLetter || (/^[ -~]$/.test(typed) && !event.shiftKey);
  if (layout === 'position' || event.altKey || !isPlain) return position;
  return typed;
}

export function matchesKeys(
  keys: string,
  event: KeyInput,
  { mac = isMac(), layout = 'character' as KeyboardLayout } = {},
): boolean {
  const wanted = parse(keys);
  const meta = Boolean(event.metaKey);
  const ctrl = Boolean(event.ctrlKey);
  const modifiers = mac
    ? meta === wanted.mod && ctrl === wanted.ctrl
    : (meta || ctrl) === (wanted.mod || wanted.ctrl);
  if (!modifiers || Boolean(event.altKey) !== wanted.alt) return false;
  // "+" needs Shift on many keyboards, so it does not matter whether it is held.
  if (wanted.key !== '=' && Boolean(event.shiftKey) !== wanted.shift) return false;
  return plainKey(event, layout) === wanted.key;
}

/** Shortcuts are written the macOS way; elsewhere the names of the keys are shown. */
export function formatKeys(keys: string, mac = isMac()): string {
  if (mac) return keys;
  return keys
    .replace(/⌘ \+/g, 'Ctrl +')
    .replace(/⇧ \+/g, 'Shift +')
    .replace(/⌥ \+/g, 'Alt +')
    .replace(/[⌘⌃]/g, 'Ctrl+')
    .replace(/⇧/g, 'Shift+')
    .replace(/⌥/g, 'Alt+')
    .replace(/⌫/g, 'Backspace');
}
