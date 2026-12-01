import type { Evdev } from 'unkernel/web';

export type BindInputPhase = 'press' | 'release';
export type BindInputObserver = (keys: string, phase: BindInputPhase) => void;

const modifiers = [
  { name: 'SUPER', flag: 'metaKey', left: 'MetaLeft', right: 'MetaRight', codes: [125, 126], aliases: ['META', 'WIN', 'MOD4'] },
  { name: 'SHIFT', flag: 'shiftKey', left: 'ShiftLeft', right: 'ShiftRight', codes: [42, 54], aliases: [] },
  { name: 'CTRL', flag: 'ctrlKey', left: 'ControlLeft', right: 'ControlRight', codes: [29, 97], aliases: ['CONTROL'] },
  { name: 'ALT', flag: 'altKey', left: 'AltLeft', right: 'AltRight', codes: [56, 100], aliases: ['MOD1'] },
] as const;
type Modifier = typeof modifiers[number];
type ModifierFlags = Pick<KeyboardEvent, Modifier['flag']>;

type Key = { name: string; code: number; extended?: true };
type PointerButton = { name: string; button: number };
type PointerWheel = { name: string; axis: 0 | 1; direction: -1 | 1 };
type Action = Key | PointerButton | PointerWheel;

const domKeys = new Map<string, Key>();
const bindKeys = new Map<string, Action>();

function addKey(name: string, domCode: string, code: number, aliases: readonly string[] = [], extended?: true) {
  const key = { name, code, extended };
  domKeys.set(domCode, key);
  for (const alias of [name, domCode, ...aliases]) bindKeys.set(alias.toUpperCase(), key);
}

// evdev assigns consecutive codes within each of these physical keyboard rows.
for (const [row, first] of [['1234567890', 2], ['QWERTYUIOP', 16], ['ASDFGHJKL', 30], ['ZXCVBNM', 44]] as const) {
  Array.from(row).forEach((key, index) => addKey(key, (first === 2 ? 'Digit' : 'Key') + key, first + index));
}
for (let i = 1; i <= 12; i++) addKey(`F${i}`, `F${i}`, i <= 10 ? i + 58 : i + 76);

const namedKeys = [
  ['Escape', 'Escape', 1, ['Esc']], ['minus', 'Minus', 12], ['equal', 'Equal', 13],
  ['BackSpace', 'Backspace', 14], ['Tab', 'Tab', 15], ['bracketleft', 'BracketLeft', 26],
  ['bracketright', 'BracketRight', 27], ['Return', 'Enter', 28], ['semicolon', 'Semicolon', 39],
  ['apostrophe', 'Quote', 40], ['grave', 'Backquote', 41], ['backslash', 'Backslash', 43],
  ['comma', 'Comma', 51], ['period', 'Period', 52], ['slash', 'Slash', 53], ['space', 'Space', 57],
  ['Caps_Lock', 'CapsLock', 58], ['Num_Lock', 'NumLock', 69], ['Scroll_Lock', 'ScrollLock', 70],
  ['Print', 'PrintScreen', 99], ['Home', 'Home', 102], ['Up', 'ArrowUp', 103],
  ['Page_Up', 'PageUp', 104], ['Left', 'ArrowLeft', 105], ['Right', 'ArrowRight', 106],
  ['End', 'End', 107], ['Down', 'ArrowDown', 108], ['Page_Down', 'PageDown', 109],
  ['Insert', 'Insert', 110], ['Delete', 'Delete', 111], ['Pause', 'Pause', 119], ['Menu', 'ContextMenu', 127],
] as const;
for (const [name, domCode, code, aliases] of namedKeys) addKey(name, domCode, code, aliases);

const mediaKeys = [
  ['XF86AudioMute', 'AudioVolumeMute', 113, ['VolumeMute']],
  ['XF86AudioLowerVolume', 'AudioVolumeDown', 114, ['VolumeDown']],
  ['XF86AudioRaiseVolume', 'AudioVolumeUp', 115, ['VolumeUp']],
  ['XF86AudioNext', 'MediaTrackNext', 163],
  ['XF86AudioPrev', 'MediaTrackPrevious', 165],
  ['XF86AudioStop', 'MediaStop', 166],
  ['XF86AudioPause', 'MediaPause', 201],
  ['XF86AudioPlay', 'MediaPlay', 207],
  ['XF86MonBrightnessDown', 'BrightnessDown', 224],
  ['XF86MonBrightnessUp', 'BrightnessUp', 225],
  ['XF86AudioMicMute', 'MicrophoneMuteToggle', 248, ['MicrophoneVolumeMute', 'MicrophoneToggle']],
] as const;
for (const [name, domCode, code, aliases] of mediaKeys) addKey(name, domCode, code, aliases, true);
domKeys.set('MediaPlayPause', { name: 'XF86AudioPlay', code: 164, extended: true });

const wheel = {
  up: { name: 'mouse_up', axis: 0, direction: -1 }, down: { name: 'mouse_down', axis: 0, direction: 1 },
  left: { name: 'mouse_left', axis: 1, direction: -1 }, right: { name: 'mouse_right', axis: 1, direction: 1 },
} as const satisfies Record<string, PointerWheel>;
for (const action of Object.values(wheel)) bindKeys.set(action.name.toUpperCase(), action);

function parseCombo(keys: string) {
  const parts = keys.trim().split(/\s*\+\s*/).map(part => part.toUpperCase());
  const last = parts.pop();
  if (!last) return;
  const mouseButton = /^MOUSE:(27[2-6])$/.exec(last)?.[1];
  const action: Action | undefined = mouseButton ? { name: `mouse:${mouseButton}`, button: Number(mouseButton) } : bindKeys.get(last);
  if (!action) return;
  const requested = new Set<Modifier>();
  for (const part of parts) {
    const modifier = modifiers.find(candidate => candidate.name === part || candidate.aliases.some(alias => alias === part));
    if (!modifier) return;
    requested.add(modifier);
  }
  return { action, modifiers: modifiers.filter(modifier => requested.has(modifier)) };
}

export function canonicalBindCombo(keys: string) {
  const combo = parseCombo(keys);
  return combo ? [...combo.modifiers.map(modifier => modifier.name), combo.action.name].join(' + ')
    : keys.trim().replace(/\s*\+\s*/g, ' + ');
}

function observedCombo(event: ModifierFlags, name: string) {
  return [...modifiers.filter(modifier => event[modifier.flag]).map(modifier => modifier.name), name].join(' + ');
}

const charKeys: Readonly<Record<string, { name: string; shift?: true }>> = {
  ' ': { name: 'space' },
  '-': { name: 'minus' }, '_': { name: 'minus', shift: true },
  '=': { name: 'equal' }, '+': { name: 'equal', shift: true },
  '[': { name: 'bracketleft' }, '{': { name: 'bracketleft', shift: true },
  ']': { name: 'bracketright' }, '}': { name: 'bracketright', shift: true },
  ';': { name: 'semicolon' }, ':': { name: 'semicolon', shift: true },
  "'": { name: 'apostrophe' }, '"': { name: 'apostrophe', shift: true },
  '`': { name: 'grave' }, '~': { name: 'grave', shift: true },
  '\\': { name: 'backslash' }, '|': { name: 'backslash', shift: true },
  ',': { name: 'comma' }, '<': { name: 'comma', shift: true },
  '.': { name: 'period' }, '>': { name: 'period', shift: true },
  '/': { name: 'slash' }, '?': { name: 'slash', shift: true },
  '!': { name: '1', shift: true }, '@': { name: '2', shift: true },
  '#': { name: '3', shift: true }, '$': { name: '4', shift: true },
  '%': { name: '5', shift: true }, '^': { name: '6', shift: true },
  '&': { name: '7', shift: true }, '*': { name: '8', shift: true },
  '(': { name: '9', shift: true }, ')': { name: '0', shift: true },
  '\n': { name: 'Return' }, '\r': { name: 'Return' }, '\t': { name: 'Tab' },
};

const smartPunctuation: Readonly<Record<string, string>> = {
  '\u2018': "'", '\u2019': "'", '\u201C': '"', '\u201D': '"', '\u2013': '-', '\u2014': '-',
};

function charKey(raw: string): { name: string; shift?: true } | undefined {
  const ch = smartPunctuation[raw] ?? raw;
  if (ch.length !== 1) return;
  if (ch >= 'a' && ch <= 'z') return { name: ch.toUpperCase() };
  if (ch >= 'A' && ch <= 'Z') return { name: ch, shift: true };
  if (ch >= '0' && ch <= '9') return { name: ch };
  return charKeys[ch];
}

function joinCombo(latched: readonly string[], keyName: string, flags?: Partial<ModifierFlags>, impliedShift = false) {
  const active = modifiers
    .filter(modifier => latched.includes(modifier.name) || Boolean(flags?.[modifier.flag]) || (impliedShift && modifier.name === 'SHIFT'))
    .map(modifier => modifier.name);
  return [...active, keyName].join(' + ');
}

export function keyComboFromChar(char: string, latched: readonly string[]) {
  const mapped = charKey(char);
  if (!mapped) return;
  return joinCombo(latched, mapped.name, undefined, Boolean(mapped.shift));
}

function physicalKey(event: Pick<KeyboardEvent, 'code' | 'key'>) {
  const physical = domKeys.get(event.code);
  if (physical) return physical;
  // Some media keys arrive without a standard DOM code.
  const media = domKeys.get(event.key) ?? bindKeys.get(event.key.toUpperCase()) ?? bindKeys.get(event.code.toUpperCase());
  if (media && 'extended' in media && media.extended) return media;
}

export function latchedKeyCombo(event: Pick<KeyboardEvent, 'code' | 'key' | Modifier['flag']>, latched: readonly string[]) {
  const key = physicalKey(event);
  if (key) return joinCombo(latched, key.name, event);
  // Soft keyboards (iOS Safari, Android) often emit empty or "Unidentified" event.code.
  const byDomName = domKeys.get(event.key);
  if (byDomName) return joinCombo(latched, byDomName.name, event);
  if (event.key === 'Esc') return joinCombo(latched, 'Escape', event);
  const byChar = charKey(event.key);
  if (byChar) return joinCombo(latched, byChar.name, event, Boolean(byChar.shift));
}

interface KeyboardLock { lock(): Promise<void>; unlock(): void }

function keyboardLock(value: unknown): value is KeyboardLock {
  return typeof value === 'object' && value !== null && 'lock' in value && typeof value.lock === 'function'
    && 'unlock' in value && typeof value.unlock === 'function';
}

export async function lockPreviewKeyboard() {
  const fullscreen = document.fullscreenElement;
  const keyboard = 'keyboard' in navigator ? navigator.keyboard : undefined;
  if (!fullscreen || !keyboardLock(keyboard)) return false;
  try {
    await keyboard.lock();
    if (document.fullscreenElement === fullscreen) return true;
    keyboard.unlock();
  } catch { /* Keyboard Lock may be denied. */ }
  return false;
}

export function unlockPreviewKeyboard() {
  const keyboard = 'keyboard' in navigator ? navigator.keyboard : undefined;
  if (keyboardLock(keyboard)) keyboard.unlock();
}

function previewWheelIsInput(event: WheelEvent) {
  return event.metaKey || event.ctrlKey || event.altKey;
}

export function wireBindInput(
  canvas: HTMLCanvasElement, viewport: HTMLElement, evdev: Evdev,
  mapKey: (code: string) => number | undefined, signal: AbortSignal, observe?: BindInputObserver,
) {
  const pressed = new Map<string, { code: number; combo?: string }>();
  const listeners = { signal };
  const buttonCodes = [272, 274, 273, 275, 276];
  let touch: { id: number; x: number; y: number } | undefined;
  let grabbed: number | undefined;

  const release = () => {
    evdev.releaseAll();
    pressed.clear();
    touch = undefined;
    grabbed = undefined;
  };

  canvas.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const key = physicalKey(event);
    const code = key?.code ?? mapKey(event.code);
    if (!code || code < 0) return;
    event.preventDefault();
    const id = event.code === 'Unidentified' || !event.code ? event.key : event.code;
    if (event.repeat || pressed.has(id)) return;
    const combo = key && observedCombo(event, key.name);
    if (!evdev.key(code, true)) return;
    pressed.set(id, { code, combo });
    if (combo) observe?.(combo, 'press');
  }, listeners);
  window.addEventListener('keyup', event => {
    const id = event.code === 'Unidentified' || !event.code ? event.key : event.code;
    const key = pressed.get(id);
    if (!key) return;
    event.preventDefault();
    evdev.key(key.code, false);
    pressed.delete(id);
    if (key.combo) observe?.(key.combo, 'release');
  }, listeners);
  canvas.addEventListener('blur', release, listeners);
  window.addEventListener('blur', release, listeners);
  signal.addEventListener('abort', release, { once: true });

  const point = (event: PointerEvent) => {
    const bounds = canvas.getBoundingClientRect();
    return evdev.moveTo((event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height);
  };

  const button = (event: PointerEvent, down: boolean) => {
    const code = buttonCodes[event.button];
    if (code === undefined) return;
    if (evdev.tabletButton(code, down)) observe?.(observedCombo(event, `mouse:${code}`), down ? 'press' : 'release');
  };

  canvas.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch' && viewport.hasAttribute('data-actual-size')) {
      touch = event.isPrimary ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined;
      return;
    }
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    point(event);
    button(event, true);
    grabbed = event.pointerId;
    canvas.setPointerCapture(event.pointerId);
  }, listeners);
  canvas.addEventListener('pointermove', event => {
    if (touch?.id === event.pointerId && Math.hypot(event.clientX - touch.x, event.clientY - touch.y) > 6) touch = undefined;
    if (event.pointerType !== 'touch' || grabbed === event.pointerId) point(event);
  }, listeners);
  canvas.addEventListener('pointerup', event => {
    if (touch?.id === event.pointerId) {
      touch = undefined;
      canvas.focus({ preventScroll: true });
      point(event);
      button(event, true);
    }
    point(event);
    button(event, false);
    if (event.buttons === 0) grabbed = undefined;
  }, listeners);
  canvas.addEventListener('pointercancel', release, listeners);
  canvas.addEventListener('contextmenu', event => event.preventDefault(), listeners);
  canvas.addEventListener('wheel', event => {
    if (viewport.hasAttribute('data-actual-size') && !previewWheelIsInput(event)) return;
    if (!event.deltaY) return;
    event.preventDefault();
    const action = event.deltaY < 0 ? wheel.up : wheel.down;
    if (evdev.tabletWheel(-action.direction)) observe?.(observedCombo(event, action.name), 'press');
  }, { ...listeners, passive: false });

  return {
    focusKeyboard() {
      canvas.focus({ preventScroll: true });
      return document.activeElement === canvas;
    },
    triggerBind(keys: string) {
      const combo = parseCombo(keys);
      if (!combo || !evdev.keyboardOpen) return false;
      const { action } = combo;
      if ('axis' in action && action.axis !== 0) return false;
      const held = [...pressed.values()].filter(({ code }) =>
        modifiers.some(modifier => modifier.codes.some(candidate => candidate === code)));
      for (const { code } of held) evdev.key(code, false);
      for (const modifier of combo.modifiers) evdev.key(modifier.codes[0], true);
      const label = canonicalBindCombo(keys);
      observe?.(label, 'press');
      if ('code' in action) evdev.key(action.code, true);
      else if ('button' in action) evdev.tabletButton(action.button, true);
      else evdev.tabletWheel(-action.direction);
      if ('code' in action) evdev.key(action.code, false);
      else if ('button' in action) evdev.tabletButton(action.button, false);
      if (!('axis' in action)) observe?.(label, 'release');
      for (const modifier of [...combo.modifiers].reverse()) evdev.key(modifier.codes[0], false);
      for (const { code } of held) evdev.key(code, true);
      return true;
    },
  };
}
