import { record, utf8Length } from './appearance';

export interface WaybarSource { entry: string; style?: string; files: Record<string, string> }
export interface WaybarPreview {
  files: Record<string, string>;
  fonts?: ReadonlyMap<string, Uint8Array>;
}

export const maxWaybarBytes = 192 * 1024;
export const maxWaybarFontBytes = 12 * 1024 * 1024;
export const maxWaybarFiles = 64;
const safeFilename = /^[a-z0-9_][a-z0-9_. -]*(?:\/[a-z0-9_][a-z0-9_. -]*)*$/i;

export function waybarFileKind(name: string) {
  if (name.length > 128 || !safeFilename.test(name) || name.split('/').some(seg => seg === '.' || seg === '..')) return;
  const base = name.split('/').at(-1) ?? name;
  if (/\.css$/i.test(base)) return 'style';
  if (/\.(ttf|otf)$/i.test(base)) return 'font';
  if (!base.includes('.') || /\.jsonc?$/i.test(base)) return 'config';
}

export function readWaybarSource(input: unknown): WaybarSource | undefined {
  const data = record(input);
  const files = record(data?.files);
  if (!files || typeof data?.entry !== 'string' || waybarFileKind(data.entry) !== 'config' || !Object.hasOwn(files, data.entry)) return;
  const style = data.style;
  if (style !== undefined && (typeof style !== 'string' || waybarFileKind(style) !== 'style' || !Object.hasOwn(files, style))) return;
  const entries = Object.entries(files);
  if (entries.length > maxWaybarFiles) return;
  const text: Array<[string, string]> = [];
  let bytes = 0;
  for (const [name, contents] of entries) {
    const kind = waybarFileKind(name);
    if ((kind !== 'config' && kind !== 'style') || typeof contents !== 'string') return;
    bytes += utf8Length(contents);
    if (bytes > maxWaybarBytes) return;
    text.push([name, contents]);
  }
  return { entry: data.entry, ...(style ? { style } : {}), files: Object.fromEntries(text) };
}

const jsonString = /"(?:\\[\s\S]|[^"\\])*"/.source;
function parseJsonc(text: string): unknown {
  const comments = new RegExp(jsonString + String.raw`|//[^\r\n]*|/\*[\s\S]*?\*/`, 'g');
  const trailing = new RegExp(jsonString + String.raw`|,(?=\s*[}\]])`, 'g');
  return JSON.parse(text.replace(comments, token => token.startsWith('"') ? token : token.replace(/[^\r\n]/g, ' '))
    .replace(trailing, token => token === ',' ? ' ' : token));
}

export function waybarReferences(kind: 'config' | 'style', text: string): string[] {
  const refs: string[] = [];
  if (kind === 'config') {
    try {
      const data = parseJsonc(text);
      for (const item of Array.isArray(data) ? data : [data]) {
        const bar = record(item);
        const includes = typeof bar?.include === 'string' ? [bar.include] : Array.isArray(bar?.include) ? bar.include : [];
        for (const path of includes) {
          if (typeof path === 'string' && path.trim()) refs.push(path.trim());
        }
      }
    } catch { /* Caller validates JSONC during compileWaybar. */ }
    return refs;
  }
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const match of stripped.matchAll(/@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^"'\s);]+))/gi)) {
    const path = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (path) refs.push(path);
  }
  return refs;
}

type Settings = Record<string, unknown>;

const moduleAlias: ReadonlyMap<string, string> = new Map([
  ['sway/workspaces', 'hyprland/workspaces'], ['niri/workspaces', 'hyprland/workspaces'],
  ['sway/window', 'hyprland/window'], ['niri/window', 'hyprland/window'],
  ['sway/mode', 'hyprland/submap'], ['sway/language', 'hyprland/language'],
]);

const nativeModules = new Set([
  'hyprland/workspaces', 'hyprland/window', 'hyprland/submap', 'hyprland/language',
  'ext/workspaces', 'wlr/taskbar', 'clock', 'cpu', 'memory', 'disk', 'load',
]);
const nativeOptions = new Set([
  'format', 'format-icons', 'format-alt', 'format-empty', 'format-window-separator', 'window-rewrite',
  'window-rewrite-default', 'rewrite', 'rewrite-rule', 'rewrite-default', 'tooltip', 'tooltip-format',
  'max-length', 'min-length', 'justify', 'align', 'rotate', 'interval', 'spacing', 'sort-by-number',
  'sort-by-name', 'sort-by-id', 'active-only', 'all-outputs', 'ignore-hidden', 'ignore-workspaces',
  'show-special', 'special-visible-only', 'disable-scroll', 'persistent-workspaces', 'separate-outputs',
  'icon', 'icon-size', 'timezone', 'timezones', 'locale', 'format-default', 'format-updated', 'states',
]);
const layoutOptions = new Set([
  'name', 'layer', 'position', 'height', 'width', 'spacing', 'exclusive', 'fixed-center',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'mode', 'passthrough',
  'expand-left', 'expand-center', 'expand-right',
]);
const groups = ['modules-left', 'modules-center', 'modules-right'] as const;

const samples = new Map<string, Record<string, string | number>>([
  ['pulseaudio', { icon: '󰕾', volume: 65, format_source: '󰍬 56%', desc: 'Preview audio', source_volume: 56 }],
  ['wireplumber', { icon: '󰕾', volume: 65, node_name: 'Preview audio' }],
  ['backlight', { icon: '󰃠', percent: 75 }],
  ['battery', { icon: '󰂁', capacity: 82, power: 12, time: '3h 20m' }],
  ['network', { icon: '󰤥', essid: 'Wi-Fi', signalStrength: 82, ifname: 'wlan0', ipaddr: '192.0.2.10', cidr: 24, gwaddr: '192.0.2.1', bandwidthUpBits: '120k', bandwidthDownBits: '1.4M', bandwidthUpBytes: '15K', bandwidthDownBytes: '180K' }],
  ['temperature', { icon: '', temperatureC: 44, temperatureF: 111, temperatureK: 317 }],
  ['mpd', { icon: '󰎈', artist: 'Radio', title: 'Lo-Fi Beats', album: 'Demo', stateIcon: '', volume: 65, songPosition: 1, songLength: 4 }],
  ['mpris', { player: 'Player', status: 'playing', artist: 'Radio', title: 'Lo-Fi Beats', dynamic: 'Lo-Fi Beats' }],
  ['power-profiles-daemon', { icon: '󰾅', profile: 'balanced' }],
  ['keyboard-state', { name: 'Caps', icon: '󰍀', status: 'unlocked' }],
  ['idle_inhibitor', { icon: '󰛑', status: 'deactivated' }],
  ['bluetooth', { icon: '󰂯', status: 'on', num_connections: 1, device_alias: 'Headphones', controller_alias: 'Host', device_battery_percentage: 85 }],
  ['upower', { percentage: 82, time: '3h 20m' }],
  ['privacy', { icon: '󰍬' }],
  ['gamemode', { icon: '󰊗' }],
  ['tray', { icon: '󰍜' }],
  ['user', { user: 'user', work_d: 0, work_H: 2, work_M: 14, work_S: 30 }],
  ['systemd-failed-units', { nr_failed: 0, nr_failed_system: 0, nr_failed_user: 0 }],
]);

const customIconHints: ReadonlyArray<[RegExp, string]> = [
  [/logout|power|shutdown|wlogout/i, '󰐥'],
  [/dunst|notif|swaync|mako|bell/i, '󰂚'],
  [/night|sunset|redshift|gammastep|hyprsunset/i, '󰖔'],
  [/airplane|flight/i, '󰀝'],
  [/webcam|camera/i, '󰄀'],
  [/launcher|menu|arch|nix|omarchy|logo|start|distro|os/i, '󰣇'],
  [/lock/i, '󰌾'],
  [/clip/i, '󰅌'],
  [/weather/i, '󰖐 21°'],
  [/update|pacman|yay|paru|pkg/i, '󰚰'],
  [/media|music|spotify|player|mpris/i, '󰎈'],
  [/color|picker/i, '󰈊'],
  [/cava|vis/i, '▁▃▅▇▅▃'],
  [/theme|wall|waybar/i, '󰸉'],
  [/expand|arrow|chevron|drawer/i, ''],
  [/sep|pipe|divider/i, '|'],
  [/dot/i, '•'],
];

function staticExecText(exec: unknown): string | undefined {
  if (typeof exec !== 'string') return;
  const trimmed = exec.trim();
  if (!/^(?:echo|printf)\b/.test(trimmed)) return;
  const jsonText = /"text"\s*:\s*"((?:\\.|[^"\\]){1,64})"/.exec(trimmed)?.[1];
  if (jsonText !== undefined) {
    try { return JSON.parse('"' + jsonText + '"') as string; } catch { return jsonText; }
  }
}

function isConditionalCustom(name: string, settings: Settings): boolean {
  if (!name.startsWith('custom/')) return false;
  const hasStaticFormat = typeof settings.format === 'string' && !/^\s*(?:\{\s*(?:text)?\s*\})?\s*$/.test(settings.format);
  if (typeof settings['exec-if'] === 'string' && !hasStaticFormat) return true;
  const icons = record(settings['format-icons']);
  if (icons && (icons.idle === '' || icons.none === '' || icons.off === '')) return true;
  if (/(?:indicator|recording|screenrec)$/i.test(name) && typeof settings.exec === 'string' && !hasStaticFormat) return true;
  return false;
}

function pickFormatIcon(settings: Settings, sample: Record<string, string | number> | undefined): string | undefined {
  const raw = settings['format-icons'];
  const percent = Number(sample?.volume ?? sample?.capacity ?? sample?.percent ?? 50);
  const fromArray = (arr: unknown[]): string | undefined => {
    const strings = arr.filter((item): item is string => typeof item === 'string');
    return strings.length ? strings[Math.min(strings.length - 1, Math.floor(strings.length * percent / 100))] : undefined;
  };
  if (Array.isArray(raw)) return fromArray(raw);
  const obj = record(raw);
  if (!obj) return;
  const preferred = [sample?.status, 'default', 'unlocked', 'deactivated', 'Playing', 'playing', 'on', 'wifi', 'headphone']
    .filter((key): key is string => typeof key === 'string');
  for (const key of preferred) {
    const val = obj[key];
    if (typeof val === 'string') return val;
    if (Array.isArray(val)) {
      const picked = fromArray(val);
      if (picked !== undefined) return picked;
    }
  }
  for (const val of Object.values(obj)) {
    if (typeof val === 'string' && val) return val;
    if (Array.isArray(val)) {
      const picked = fromArray(val);
      if (picked) return picked;
    }
  }
}

function pickOptions(input: Settings, allowed: ReadonlySet<string>, kind?: string) {
  return Object.fromEntries(Object.entries(input).filter(([key]) =>
    allowed.has(key) || (kind === 'hyprland/language' && /^format-[a-z]{2,8}(?:-[\w-]+)?$/i.test(key))));
}

function resolveWaybarPath(fromFile: string, rawPath: string, files: Record<string, string>, kind: 'config' | 'style') {
  if (/^[a-z][a-z0-9+.-]*:/i.test(rawPath) || rawPath.startsWith('//')) return;
  const cleaned = rawPath.trim()
    .replace(/^(?:~|\$HOME)\/\.config\/waybar\//i, '')
    .replace(/^.*\/waybar\//i, '');
  const baseDir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '';
  const candidates: string[] = [];
  if (!cleaned.startsWith('/') && !cleaned.startsWith('~')) {
    const stack: string[] = [];
    for (const part of [...(baseDir ? baseDir.split('/') : []), ...cleaned.split('/')]) {
      if (!part || part === '.') continue;
      if (part === '..') { stack.pop(); continue; }
      stack.push(part);
    }
    if (stack.length) candidates.push(stack.join('/'));
    if (cleaned.replace(/^\.\//, '')) candidates.push(cleaned.replace(/^\.\//, ''));
  }
  const base = rawPath.split('/').at(-1);
  if (base) candidates.push(base);
  for (const candidate of candidates) {
    if (waybarFileKind(candidate) === kind && Object.hasOwn(files, candidate)) return candidate;
  }
  if (base) {
    const matches = Object.keys(files).filter(name => waybarFileKind(name) === kind && (name.split('/').at(-1) ?? name) === base);
    if (matches.length === 1) return matches[0];
  }
}

function mergeSettings(primary: Settings, included: Settings): Settings {
  const fields = new Map(Object.entries(primary));
  for (const [key, value] of Object.entries(included)) {
    if (!fields.has(key)) fields.set(key, value);
    else {
      const current = record(fields.get(key));
      const defaults = record(value);
      if (current && defaults) fields.set(key, mergeSettings(current, defaults));
    }
  }
  return Object.fromEntries(fields);
}

function flattenConfig(source: WaybarSource, notices: Set<string>) {
  const cache = new Map<string, unknown>();
  const read = (file: string) => {
    if (!cache.has(file)) {
      try { cache.set(file, parseJsonc(source.files[file]!)); }
      catch (error) { throw new Error(file + ': ' + (error instanceof Error ? error.message : 'Invalid JSONC')); }
    }
    return cache.get(file);
  };
  const resolve = (currentFile: string, bar: Settings, visited: Set<string>): Settings => {
    let merged = bar;
    const includes = typeof bar.include === 'string' ? [bar.include] : Array.isArray(bar.include) ? bar.include : [];
    for (const path of includes) {
      if (typeof path !== 'string') continue;
      const name = resolveWaybarPath(currentFile, path, source.files, 'config');
      if (!name) {
        notices.add('Config include is unavailable: ' + path);
        continue;
      }
      if (visited.has(name)) continue;
      visited.add(name);
      const included = record(read(name));
      if (included) merged = mergeSettings(merged, resolve(name, included, visited));
      else notices.add('Config include needs a single bar object: ' + name);
    }
    return merged;
  };
  const data = read(source.entry);
  const bars = (Array.isArray(data) ? data : [data]).map(record);
  if (!bars.length || bars.length > 8 || bars.some(bar => !bar)) throw new Error('Provide one Waybar object or up to eight bars.');
  return bars.flatMap(bar => bar ? [resolve(source.entry, bar, new Set([source.entry]))] : []);
}

function simulatedFormat(name: string, base: string, settings: Settings) {
  const sample = samples.get(base);
  const label = name.replace(/^custom\//, '').replaceAll('-', ' ');
  const pickedIcon = pickFormatIcon(settings, sample);
  const icon = pickedIcon ?? sample?.icon ?? '󰍜';
  const execText = name.startsWith('custom/') ? staticExecText(settings.exec) : undefined;
  const customHint = name.startsWith('custom/')
    ? (execText ?? pickedIcon ?? customIconHints.find(([re]) => re.test(name))?.[1] ?? '󰍜')
    : undefined;
  const hasExplicitFormat = typeof settings.format === 'string';
  const format = base === 'network' && typeof settings['format-wifi'] === 'string' ? settings['format-wifi']
    : hasExplicitFormat ? settings.format
    : sample ? '{icon}' + (base === 'network' ? ' {essid}' : '')
    : customHint ?? label;
  let formatSource = sample?.format_source;
  if (base === 'pulseaudio' && typeof settings['format-source'] === 'string') {
    formatSource = settings['format-source'].replace(/\{volume(?::[^{}]*)?\}/g, String(sample?.source_volume ?? 56));
  }
  const barePlaceholder = hasExplicitFormat && /^\s*\{\s*(?:text)?\s*\}\s*$/.test(settings.format as string);
  const countCustom = name.startsWith('custom/') && typeof settings.exec === 'string' && /update|pacman|yay|paru|pkg|unread|count/i.test(name);
  const textValue = name.startsWith('custom/') && typeof settings.exec === 'string' && (!hasExplicitFormat || barePlaceholder)
    ? (customHint ?? label)
    : countCustom ? '3' : label;
  const tokens: Settings = {
    ...sample,
    ...(formatSource !== undefined ? { format_source: formatSource } : {}),
    text: textValue,
    icon,
  };
  const value = String(format).replace(/\{([\w-]*)(?::[^{}]*)?\}/g,
    (_, key: string) => String((Object.hasOwn(tokens, key) ? tokens[key] : undefined) ?? (key ? '–' : textValue)));
  return value.replace(/[{}]/g, brace => brace + brace);
}

function remapWorkspaces(workspaces: unknown) {
  const values = record(workspaces);
  if (!values) return;
  const entries = Object.entries(values);
  if (!entries.length) return;
  // Older configs use output names or "*" as keys with workspace ID arrays.
  if (entries.every(([output, items]) => !/^\d+$/.test(output) && (output === '*' || /^\w+-\d+$/.test(output)) && Array.isArray(items)
    && items.every(item => typeof item === 'number' || (typeof item === 'string' && /^\d+$/.test(item))))) {
    return Object.fromEntries(entries.flatMap(([, items]) => Array.isArray(items) ? items.map(id => [String(id), []]) : []));
  }
  return Object.fromEntries(entries.filter(([key, value]) => /^[^\x00-\x1f]{1,128}$/.test(key)
    && (Array.isArray(value) || (key === '*' && typeof value === 'number')))
    .map(([key, value]) => [key, Array.isArray(value) ? [] : value]));
}

export function compileWaybar(source: WaybarSource, defaultStyle: string) {
  const validated = readWaybarSource(source);
  if (!validated) throw new Error('Use distinct Waybar config and CSS files within 192 KiB.');
  const notices = new Set<string>();
  const cssIds = new Map<string, string>();
  const bars = flattenConfig(validated, notices).map(bar => {
    const result = pickOptions(bar, layoutOptions);
    if (bar.output !== undefined) notices.add('Output filters use the virtual display.');
    const converted = new Map<string, string>();
    const include = (names: unknown, depth = 0): string[] => {
      if (!Array.isArray(names)) return [];
      return names.flatMap(name => {
        if (typeof name !== 'string' || !/^[\w-]+(?:\/[\w-]+)?(?:#[\w-]+)?$/.test(name)) return [];
        const existing = converted.get(name);
        if (existing !== undefined) return existing ? [existing] : [];
        if (converted.size >= 80) return [];
        const [base = '', instance] = name.split('#');
        const kind = moduleAlias.get(base) ?? base;
        const settings = record(bar[name]) ?? (instance ? record(bar[base]) : undefined) ?? {};
        if (Object.keys(settings).some(key => /^(?:exec(?:-|$)|on-|menu-actions$)/.test(key))) notices.add('Commands disabled in ' + name + '.');
        if (kind.startsWith('group/')) {
          if (depth >= 2) return [];
          converted.set(name, name);
          const children = include(Array.isArray(settings.modules) ? settings.modules : [], depth + 1);
          const drawer = record(settings.drawer);
          result[name] = { modules: children, orientation: settings.orientation,
            ...(drawer ? { drawer: pickOptions(drawer, new Set(['transition-duration', 'children-class', 'transition-left-to-right', 'click-to-reveal'])) } : {}) };
          return children.length ? [name] : [];
        }
        let target = kind + (instance ? '#' + instance : '');
        if (!nativeModules.has(kind)) {
          if (isConditionalCustom(name, settings)) {
            notices.add('Conditional module ' + name + ' hidden in preview.');
            converted.set(name, '');
            return [];
          }
          target = kind.startsWith('custom/') ? name : 'custom/preview-' + kind.replaceAll('/', '-') + (instance ? '#' + instance : '');
          result[target] = { format: simulatedFormat(name, kind, settings), interval: 1, tooltip: false };
          notices.add('Sample data for ' + name + '.');
          if (!kind.startsWith('custom/')) cssIds.set(kind, 'custom-preview-' + kind.replaceAll('/', '-'));
        } else {
          const options = pickOptions(settings, nativeOptions, kind);
          if (kind !== base) {
            notices.add(base + ' uses ' + kind + ' in the preview.');
            if (base === 'sway/mode') cssIds.set('mode', 'submap');
          }
          if (kind === 'ext/workspaces') options['on-click'] = 'activate';
          if (kind === 'hyprland/workspaces') {
            const icons = record(options['format-icons']);
            if (icons && !icons.active && icons.focused) options['format-icons'] = { ...icons, active: icons.focused };
            const workspaces = remapWorkspaces(options['persistent-workspaces']);
            if (workspaces) {
              options['persistent-workspaces'] = workspaces;
              if (JSON.stringify(workspaces) !== JSON.stringify(settings['persistent-workspaces'])) notices.add('Persistent workspaces use the virtual display.');
            } else delete options['persistent-workspaces'];
          }
          if (typeof options.interval === 'number') options.interval = Math.max(1, Math.min(3600, options.interval));
          if (kind === 'disk') options.path = '/';
          result[target] = options;
        }
        converted.set(name, target);
        return [target];
      });
    };
    for (const group of groups) result[group] = include(bar[group]);
    if (groups.every(group => Array.isArray(result[group]) && result[group].length === 0)) {
      throw new Error('The Waybar config needs at least one module.');
    }
    return result;
  });
  const style = validated.style ?? (Object.hasOwn(validated.files, 'style.css') ? 'style.css'
    : Object.keys(validated.files).find(name => waybarFileKind(name) === 'style'));
  const seenStyles = new Set<string>();
  const css = (file: string): string => {
    if (seenStyles.has(file)) return '';
    seenStyles.add(file);
    return validated.files[file]!.replace(/\/\*[\s\S]*?\*\/|@import\b[^;]*;|url\s*\([^)]*\)/gi, token => {
      if (token.startsWith('/*')) return token;
      if (/^url/i.test(token)) {
        notices.add('CSS images are skipped in the preview.');
        return 'none';
      }
      const target = /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^"'\s);]+))/i.exec(token);
      const path = target?.[1] ?? target?.[2] ?? target?.[3];
      const name = path && resolveWaybarPath(file, path, validated.files, 'style');
      if (name) return css(name);
      notices.add('CSS import is unavailable: ' + (path ?? token));
      return '';
    });
  };
  const stylesheet = (style ? css(style) : defaultStyle).replace(/#([\w-]+)\b/g, (selector, id: string) => {
    const simulated = cssIds.get(id);
    return simulated ? '#' + simulated : selector;
  });
  return {
    files: { 'config.jsonc': JSON.stringify(bars.length === 1 ? bars[0] : bars, null, 2), 'style.css': stylesheet },
    notices: [...notices].slice(0, 80),
  };
}
