export interface Appearance {
  activeOpacity: number;
  inactiveOpacity: number;
  blur: boolean;
  blurSize: number;
  blurPasses: number;
  rounding: number;
  borderSize: number;
  activeBorder: string;
  inactiveBorder: string;
  innerGap: number;
  outerGap: number;
}

export const options = {
  activeOpacity: { path: 'decoration.active_opacity', label: 'Active opacity', min: 0, max: 1, step: 0.01, initial: 1 },
  inactiveOpacity: { path: 'decoration.inactive_opacity', label: 'Inactive opacity', min: 0, max: 1, step: 0.01, initial: 1 },
  blur: { path: 'decoration.blur.enabled', label: 'Background blur', initial: true },
  blurSize: { path: 'decoration.blur.size', label: 'Blur size', min: 1, max: 30, step: 1, initial: 8 },
  blurPasses: { path: 'decoration.blur.passes', label: 'Blur passes', min: 1, max: 10, step: 1, initial: 1 },
  rounding: { path: 'decoration.rounding', label: 'Corner radius', min: 0, max: 40, step: 1, initial: 0 },
  borderSize: { path: 'general.border_size', label: 'Border width', min: 0, max: 12, step: 1, initial: 1 },
  activeBorder: { path: 'general.col.active_border', label: 'Active border', initial: '#ffffff' },
  inactiveBorder: { path: 'general.col.inactive_border', label: 'Inactive border', initial: '#444444' },
  innerGap: { path: 'general.gaps_in', label: 'Inner gaps', min: 0, max: 60, step: 1, initial: 5 },
  outerGap: { path: 'general.gaps_out', label: 'Outer gaps', min: 0, max: 60, step: 1, initial: 20 },
} as const;

export type AppearanceKey = keyof Appearance;
export const keys = Object.keys(options) as AppearanceKey[];
export const defaults: Appearance = {
  activeOpacity: options.activeOpacity.initial,
  inactiveOpacity: options.inactiveOpacity.initial,
  blur: options.blur.initial,
  blurSize: options.blurSize.initial,
  blurPasses: options.blurPasses.initial,
  rounding: options.rounding.initial,
  borderSize: options.borderSize.initial,
  activeBorder: options.activeBorder.initial,
  inactiveBorder: options.inactiveBorder.initial,
  innerGap: options.innerGap.initial,
  outerGap: options.outerGap.initial,
};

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

export function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;
}

function numberValue(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return NaN;
  const first = value.trim().split(/\s+/)[0] ?? '';
  return /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(first) ? Number(first) : NaN;
}

function colorValue(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return '#' + (value >>> 0).toString(16).padStart(8, '0').slice(2);
  }
  if (typeof value !== 'string') return;
  const color = /^(?:#([\da-f]{6})(?![\da-f])|rgba?\(([\da-f]{6})(?:[\da-f]{2})?\)|(?:0x)?[\da-f]{2}([\da-f]{6})(?![\da-f]))/i.exec(value.trim());
  const hex = color?.[1] ?? color?.[2] ?? color?.[3];
  if (hex) return '#' + hex.toLowerCase();
  // Hyprland's JSON custom-color value may contain decimal ARGB numbers.
  if (/^\d+(?:\s|$)/.test(value.trim())) return colorValue(numberValue(value));
}

export function setOption(appearance: Appearance, key: AppearanceKey, value: unknown): boolean {
  switch (key) {
    case 'blur':
      if ([true, 1, 'true', 'yes', 'on', '1'].some((token) => token === value)) appearance.blur = true;
      else if ([false, 0, 'false', 'no', 'off', '0'].some((token) => token === value)) appearance.blur = false;
      else return false;
      return true;
    case 'activeBorder':
    case 'inactiveBorder': {
      const color = colorValue(value);
      if (!color) return false;
      appearance[key] = color;
      return true;
    }
    default: {
      const number = numberValue(value);
      if (!Number.isFinite(number)) return false;
      const { min, max, step } = options[key];
      appearance[key] = Number(Math.min(max, Math.max(min, Math.round(number / step) * step)).toFixed(2));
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

export function appearanceLua(appearance: Appearance) {
  const values = keys.map((key) => {
    const value = appearance[key];
    const literal = typeof value === 'string' ? JSON.stringify(`rgb(${value.slice(1)})`) : value;
    return `  ["${options[key].path}"] = ${literal},`;
  });
  return `hl.config({\n${values.join('\n')}\n})`;
}
