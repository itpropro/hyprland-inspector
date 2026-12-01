import type { MasterOrientation, ScrollingDirection, WorkspaceLayout } from './workspaces';

export type { MasterOrientation, ScrollingDirection };
export type MasterNewStatus = 'slave' | 'master' | 'inherit';

export interface Appearance {
  layout: WorkspaceLayout;
  innerGap: number;
  outerGap: number;
  dwindleSplitRatio: number;
  dwindleForceSplit: number;
  dwindlePreserveSplit: boolean;
  dwindleSmartSplit: boolean;
  dwindleSplitWidthMultiplier: number;
  masterMfact: number;
  masterOrientation: MasterOrientation;
  masterNewStatus: MasterNewStatus;
  masterNewOnTop: boolean;
  scrollingColumnWidth: number;
  scrollingDirection: ScrollingDirection;
  scrollingFocusFitMethod: number;
  scrollingFullscreenOnOneColumn: boolean;
  scrollingWrapFocus: boolean;
  rounding: number;
  roundingPower: number;
  borderSize: number;
  activeBorder: string;
  inactiveBorder: string;
  activeOpacity: number;
  inactiveOpacity: number;
  dimInactive: boolean;
  dimStrength: number;
  blur: boolean;
  blurSize: number;
  blurPasses: number;
  blurVibrancy: number;
  shadow: boolean;
  shadowRange: number;
  shadowRenderPower: number;
  shadowSharp: boolean;
  shadowColor: string;
  animations: boolean;
  animateManualResizes: boolean;
  resizeOnBorder: boolean;
  snapFloating: boolean;
  followMouse: number;
}

export type ChoiceOption<T extends string | number = string | number> = {
  readonly value: T;
  readonly label: string;
};

type RangeSpec = {
  readonly kind: 'range';
  readonly path: string;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly initial: number;
  readonly format?: 'percent' | 'decimal';
};

type BooleanSpec = {
  readonly kind: 'boolean';
  readonly path: string;
  readonly label: string;
  readonly initial: boolean;
};

type ColorSpec = {
  readonly kind: 'color';
  readonly path: string;
  readonly label: string;
  readonly initial: string;
  readonly alpha?: string;
};

type SelectSpec<T extends string | number = string | number> = {
  readonly kind: 'select';
  readonly path: string;
  readonly label: string;
  readonly choices: readonly ChoiceOption<T>[];
  readonly initial: T;
};

export type OptionSpec = RangeSpec | BooleanSpec | ColorSpec | SelectSpec;

export const options = {
  layout: {
    kind: 'select', path: 'general.layout', label: 'Default layout', initial: 'dwindle' as WorkspaceLayout,
    choices: [
      { value: 'dwindle', label: 'Dwindle' },
      { value: 'master', label: 'Master' },
      { value: 'scrolling', label: 'Scrolling' },
      { value: 'monocle', label: 'Monocle' },
    ],
  },
  innerGap: { kind: 'range', path: 'general.gaps_in', label: 'Inner gaps', min: 0, max: 60, step: 1, initial: 5 },
  outerGap: { kind: 'range', path: 'general.gaps_out', label: 'Outer gaps', min: 0, max: 60, step: 1, initial: 20 },

  dwindleSplitRatio: { kind: 'range', path: 'dwindle.default_split_ratio', label: 'Default split ratio', min: 0.2, max: 1.8, step: 0.05, initial: 1, format: 'decimal' },
  dwindleForceSplit: {
    kind: 'select', path: 'dwindle.force_split', label: 'Force split', initial: 0,
    choices: [
      { value: 0, label: 'Follow mouse' },
      { value: 1, label: 'Left or top' },
      { value: 2, label: 'Right or bottom' },
    ],
  },
  dwindlePreserveSplit: { kind: 'boolean', path: 'dwindle.preserve_split', label: 'Preserve split', initial: false },
  dwindleSmartSplit: { kind: 'boolean', path: 'dwindle.smart_split', label: 'Smart split', initial: false },
  dwindleSplitWidthMultiplier: { kind: 'range', path: 'dwindle.split_width_multiplier', label: 'Split width factor', min: 0.5, max: 2, step: 0.05, initial: 1, format: 'decimal' },

  masterMfact: { kind: 'range', path: 'master.mfact', label: 'Master ratio', min: 0.2, max: 0.85, step: 0.01, initial: 0.55, format: 'percent' },
  masterOrientation: {
    kind: 'select', path: 'master.orientation', label: 'Orientation', initial: 'left' as MasterOrientation,
    choices: [
      { value: 'left', label: 'Left' },
      { value: 'right', label: 'Right' },
      { value: 'top', label: 'Top' },
      { value: 'bottom', label: 'Bottom' },
      { value: 'center', label: 'Center' },
    ],
  },
  masterNewStatus: {
    kind: 'select', path: 'master.new_status', label: 'New windows', initial: 'slave' as MasterNewStatus,
    choices: [
      { value: 'slave', label: 'Slave stack' },
      { value: 'master', label: 'Master' },
      { value: 'inherit', label: 'Inherit' },
    ],
  },
  masterNewOnTop: { kind: 'boolean', path: 'master.new_on_top', label: 'New on top', initial: false },

  scrollingColumnWidth: { kind: 'range', path: 'scrolling.column_width', label: 'Column width', min: 0.15, max: 1, step: 0.05, initial: 0.5, format: 'percent' },
  scrollingDirection: {
    kind: 'select', path: 'scrolling.direction', label: 'Scroll direction', initial: 'right' as ScrollingDirection,
    choices: [
      { value: 'right', label: 'Right' },
      { value: 'left', label: 'Left' },
      { value: 'down', label: 'Down' },
      { value: 'up', label: 'Up' },
    ],
  },
  scrollingFocusFitMethod: {
    kind: 'select', path: 'scrolling.focus_fit_method', label: 'Focus fit', initial: 1,
    choices: [
      { value: 0, label: 'Center' },
      { value: 1, label: 'Fit' },
      { value: 2, label: 'Clamped center' },
    ],
  },
  scrollingFullscreenOnOneColumn: { kind: 'boolean', path: 'scrolling.fullscreen_on_one_column', label: 'Fill single column', initial: true },
  scrollingWrapFocus: { kind: 'boolean', path: 'scrolling.wrap_focus', label: 'Wrap focus', initial: true },

  rounding: { kind: 'range', path: 'decoration.rounding', label: 'Corner radius', min: 0, max: 40, step: 1, initial: 0 },
  roundingPower: { kind: 'range', path: 'decoration.rounding_power', label: 'Corner curve', min: 1, max: 6, step: 0.2, initial: 2, format: 'decimal' },
  borderSize: { kind: 'range', path: 'general.border_size', label: 'Border width', min: 0, max: 12, step: 1, initial: 1 },
  activeBorder: { kind: 'color', path: 'general.col.active_border', label: 'Active border', initial: '#ffffff' },
  inactiveBorder: { kind: 'color', path: 'general.col.inactive_border', label: 'Inactive border', initial: '#444444' },

  activeOpacity: { kind: 'range', path: 'decoration.active_opacity', label: 'Active opacity', min: 0, max: 1, step: 0.01, initial: 1, format: 'percent' },
  inactiveOpacity: { kind: 'range', path: 'decoration.inactive_opacity', label: 'Inactive opacity', min: 0, max: 1, step: 0.01, initial: 1, format: 'percent' },
  dimInactive: { kind: 'boolean', path: 'decoration.dim_inactive', label: 'Dim inactive', initial: false },
  dimStrength: { kind: 'range', path: 'decoration.dim_strength', label: 'Dim strength', min: 0, max: 1, step: 0.05, initial: 0.5, format: 'percent' },
  blur: { kind: 'boolean', path: 'decoration.blur.enabled', label: 'Background blur', initial: true },
  blurSize: { kind: 'range', path: 'decoration.blur.size', label: 'Blur size', min: 1, max: 30, step: 1, initial: 8 },
  blurPasses: { kind: 'range', path: 'decoration.blur.passes', label: 'Blur passes', min: 1, max: 10, step: 1, initial: 1 },
  blurVibrancy: { kind: 'range', path: 'decoration.blur.vibrancy', label: 'Blur vibrancy', min: 0, max: 1, step: 0.01, initial: 0.17, format: 'percent' },

  shadow: { kind: 'boolean', path: 'decoration.shadow.enabled', label: 'Drop shadow', initial: true },
  shadowRange: { kind: 'range', path: 'decoration.shadow.range', label: 'Shadow range', min: 0, max: 40, step: 1, initial: 4 },
  shadowRenderPower: { kind: 'range', path: 'decoration.shadow.render_power', label: 'Shadow falloff', min: 1, max: 4, step: 1, initial: 3 },
  shadowSharp: { kind: 'boolean', path: 'decoration.shadow.sharp', label: 'Sharp shadow', initial: false },
  shadowColor: { kind: 'color', path: 'decoration.shadow.color', label: 'Shadow color', initial: '#1a1a1a', alpha: 'ee' },

  animations: { kind: 'boolean', path: 'animations.enabled', label: 'Animations', initial: true },
  animateManualResizes: { kind: 'boolean', path: 'misc.animate_manual_resizes', label: 'Animate resizes', initial: false },
  resizeOnBorder: { kind: 'boolean', path: 'general.resize_on_border', label: 'Resize on border', initial: false },
  snapFloating: { kind: 'boolean', path: 'general.snap.enabled', label: 'Snap floating', initial: false },
  followMouse: {
    kind: 'select', path: 'input.follow_mouse', label: 'Follow mouse', initial: 1,
    choices: [
      { value: 0, label: 'Click only' },
      { value: 1, label: 'Follow cursor' },
      { value: 2, label: 'Loose cursor' },
      { value: 3, label: 'Strict cursor' },
    ],
  },
} as const satisfies Record<keyof Appearance, OptionSpec>;

export type AppearanceKey = keyof Appearance;
export const keys = Object.keys(options) as AppearanceKey[];

export const defaults = Object.fromEntries(
  keys.map(key => [key, options[key].initial]),
) as unknown as Appearance;

export const sample: Appearance = {
  ...defaults,
  activeOpacity: 0.88,
  inactiveOpacity: 0.68,
  blurSize: 12,
  rounding: 12,
  borderSize: 2,
  activeBorder: '#9fead8',
  inactiveBorder: '#546584',
  innerGap: 10,
  outerGap: 18,
};

const utf8 = new TextEncoder();

export function utf8Bytes(text: string) {
  return utf8.encode(text);
}

export function utf8Length(text: string) {
  return utf8.encode(text).length;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function record(value: unknown): Record<string, unknown> | undefined {
  return isPlainObject(value) ? value : undefined;
}

function numberValue(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return NaN;
  const first = value.trim().split(/[\s,]+/)[0] ?? '';
  return /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(first) ? Number(first) : NaN;
}

function booleanValue(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 1) return true;
  if (value === 0) return false;
  if (typeof value === 'string') {
    const token = value.trim().toLowerCase();
    if (token === 'true' || token === 'yes' || token === 'on' || token === '1') return true;
    if (token === 'false' || token === 'no' || token === 'off' || token === '0') return false;
  }
}

function colorValue(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return '#' + (value >>> 0).toString(16).padStart(8, '0').slice(2);
  }
  if (typeof value !== 'string') return;
  const trimmed = value.trim();
  const color = /^(?:#([\da-f]{6})(?![\da-f])|rgba?\(([\da-f]{6})(?:[\da-f]{2})?\)|(?:0x)?[\da-f]{2}([\da-f]{6})(?![\da-f]))/i.exec(trimmed);
  const hex = color?.[1] ?? color?.[2] ?? color?.[3];
  if (hex) return '#' + hex.toLowerCase();
  const dec = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+%?)?\s*\)/i.exec(trimmed);
  if (dec) {
    const channels = [Number(dec[1]), Number(dec[2]), Number(dec[3])];
    if (channels.every(c => c >= 0 && c <= 255)) {
      return '#' + channels.map(c => c.toString(16).padStart(2, '0')).join('');
    }
  }
  // Hyprland's JSON custom-color value may contain decimal ARGB numbers.
  if (/^\d+(?:\s|$)/.test(trimmed)) return colorValue(numberValue(trimmed));
}

export function formatOptionValue(key: AppearanceKey, value: Appearance[AppearanceKey]): string {
  const spec = options[key];
  if (spec.kind === 'range') {
    const numeric = Number(value);
    if ('format' in spec && spec.format === 'percent') return `${Math.round(numeric * 100)}%`;
    if ('format' in spec && spec.format === 'decimal') return numeric.toFixed(spec.step < 0.1 ? 2 : 1);
  }
  return String(value);
}

export function setOption(appearance: Appearance, key: AppearanceKey, value: unknown): boolean {
  const spec = options[key];
  const target = appearance as unknown as Record<AppearanceKey, unknown>;
  switch (spec.kind) {
    case 'boolean': {
      const parsed = booleanValue(value);
      if (parsed === undefined) return false;
      target[key] = parsed;
      return true;
    }
    case 'color': {
      const color = colorValue(value);
      if (!color) return false;
      target[key] = color;
      return true;
    }
    case 'select': {
      const choices: readonly ChoiceOption[] = spec.choices;
      if (typeof spec.initial === 'number') {
        const numeric = numberValue(value);
        if (!Number.isFinite(numeric)) return false;
        const match = choices.find(choice => choice.value === Math.round(numeric));
        if (!match) return false;
        target[key] = match.value;
        return true;
      }
      if (typeof value !== 'string') return false;
      const normalized = value.trim().toLowerCase();
      const match = choices.find(choice => choice.value === normalized);
      if (!match) return false;
      target[key] = match.value;
      return true;
    }
    case 'range': {
      const number = numberValue(value);
      if (!Number.isFinite(number)) return false;
      const { min, max, step } = spec;
      target[key] = Number(Math.min(max, Math.max(min, Math.round(number / step) * step)).toFixed(2));
      return true;
    }
  }
}

export function readAppearance(value: unknown): Appearance | undefined {
  const input = record(value);
  if (!input) return;
  const appearance = { ...defaults };
  for (const key of keys) {
    if (!Object.hasOwn(input, key) || !setOption(appearance, key, input[key])) return;
  }
  return appearance;
}

export function fromOptions(values: ReadonlyMap<string, unknown>) {
  const appearance = { ...defaults };
  const found = keys.filter((key) => setOption(appearance, key, values.get(options[key].path)));
  return { appearance, found };
}

function formatOptionLua(key: AppearanceKey, value: Appearance[AppearanceKey]) {
  const spec = options[key];
  let literal: string | number | boolean;
  if (spec.kind === 'color') {
    const hex = String(value).slice(1);
    literal = 'alpha' in spec ? JSON.stringify(`rgba(${hex}${spec.alpha})`) : JSON.stringify(`rgb(${hex})`);
  } else if (typeof value === 'string') {
    literal = JSON.stringify(value);
  } else {
    literal = value;
  }
  return `  ["${spec.path}"] = ${literal},`;
}

export function appearanceLua(appearance: Appearance, subset: readonly AppearanceKey[] = keys) {
  if (!subset.length) return '';
  return `hl.config({\n${subset.map(key => formatOptionLua(key, appearance[key])).join('\n')}\n})`;
}

export function appearanceDiffLua(previous: Appearance, next: Appearance) {
  return appearanceLua(next, keys.filter(key => previous[key] !== next[key]));
}
