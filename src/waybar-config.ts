import { record } from './appearance';

export interface WaybarSource { entry: string; style?: string; files: Record<string, string> }
export interface WaybarPreview {
  files: Record<string, string>;
  fonts?: ReadonlyMap<string, Uint8Array>;
}

export const maxWaybarBytes = 192 * 1024;
export const maxWaybarFontBytes = 12 * 1024 * 1024;
const safeFilename = /^[a-z0-9_][a-z0-9_. -]{0,95}$/i;

export function waybarFileKind(name: string) {
  if (!safeFilename.test(name)) return;
  if (/^config$|\.jsonc?$/i.test(name)) return 'config';
  if (/\.css$/i.test(name)) return 'style';
  if (/\.(ttf|otf)$/i.test(name)) return 'font';
}

export function readWaybarSource(input: unknown): WaybarSource | undefined {
  const data = record(input);
  const files = record(data?.files);
  if (!files || typeof data?.entry !== 'string' || waybarFileKind(data.entry) !== 'config' || !Object.hasOwn(files, data.entry)) return;
  const style = data.style;
  if (style !== undefined && (typeof style !== 'string' || waybarFileKind(style) !== 'style' || !Object.hasOwn(files, style))) return;
  const entries = Object.entries(files);
  if (entries.length > 24) return;
  const text: Array<[string, string]> = [];
  const encoder = new TextEncoder();
  let bytes = 0;
  for (const [name, contents] of entries) {
    const kind = waybarFileKind(name);
    if ((kind !== 'config' && kind !== 'style') || typeof contents !== 'string') return;
    bytes += encoder.encode(contents).length;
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
  ['pulseaudio', { icon: '♪', volume: 65, format_source: '56%', desc: 'Preview audio', source_volume: 56 }],
  ['wireplumber', { icon: '♪', volume: 65, node_name: 'Preview audio' }],
  ['backlight', { icon: '☀', percent: 75 }],
  ['battery', { icon: '▰', capacity: 82, power: 12, time: '3h 20m' }],
  ['network', { icon: '◉', essid: 'Preview Wi-Fi', signalStrength: 82, ifname: 'wlan0', ipaddr: '192.0.2.10', cidr: 24, gwaddr: '192.0.2.1' }],
  ['temperature', { icon: '◈', temperatureC: 44, temperatureF: 111, temperatureK: 317 }],
  ['mpd', { icon: '♫', artist: 'Preview', title: 'Sample track', album: 'Demo', stateIcon: '♫', volume: 65, songPosition: 1, songLength: 4 }],
  ['mpris', { player: 'Preview', status: 'playing', artist: 'Preview', title: 'Sample track', dynamic: 'Sample track' }],
  ['power-profiles-daemon', { icon: '◈', profile: 'balanced' }],
  ['keyboard-state', { name: 'Num Lock', icon: '◇' }],
  ['idle_inhibitor', { icon: '◇', status: 'deactivated' }],
]);

function pickOptions(input: Settings, allowed: ReadonlySet<string>) {
  return Object.fromEntries(Object.entries(input).filter(([key]) => allowed.has(key)));
}

function localName(path: string) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('//')) return;
  return path.split('/').at(-1);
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
  const resolve = (bar: Settings, visited: Set<string>): Settings => {
    let merged = bar;
    const includes = typeof bar.include === 'string' ? [bar.include] : Array.isArray(bar.include) ? bar.include : [];
    for (const path of includes) {
      if (typeof path !== 'string') continue;
      const name = localName(path);
      if (!name || waybarFileKind(name) !== 'config' || !Object.hasOwn(source.files, name)) {
        notices.add('Config include is unavailable: ' + path);
        continue;
      }
      if (visited.has(name)) continue;
      visited.add(name);
      const included = record(read(name));
      if (included) merged = mergeSettings(merged, resolve(included, visited));
      else notices.add('Config include needs a single bar object: ' + name);
    }
    return merged;
  };
  const data = read(source.entry);
  const bars = (Array.isArray(data) ? data : [data]).map(record);
  if (!bars.length || bars.length > 8 || bars.some(bar => !bar)) throw new Error('Provide one Waybar object or up to eight bars.');
  return bars.flatMap(bar => bar ? [resolve(bar, new Set([source.entry]))] : []);
}

function simulatedFormat(name: string, base: string, settings: Settings) {
  const sample = samples.get(base);
  const label = name.replace(/^custom\//, '').replaceAll('-', ' ');
  const fallback = sample ? '{icon} ' + (base === 'network' ? '{essid}' : '') : label;
  const format = base === 'network' && typeof settings['format-wifi'] === 'string' ? settings['format-wifi'] : settings.format;
  const icons = Array.isArray(settings['format-icons']) ? settings['format-icons'] : record(settings['format-icons'])?.default;
  const percent = Number(sample?.volume ?? sample?.capacity ?? sample?.percent ?? 50);
  const icon = Array.isArray(icons) ? icons[Math.min(icons.length - 1, Math.floor(icons.length * percent / 100))] : icons;
  const tokens: Settings = { ...sample, text: label, icon: typeof icon === 'string' ? icon : sample?.icon ?? '◇' };
  const value = (typeof format === 'string' ? format : fallback).replace(/\{([\w-]*)(?::[^{}]*)?\}/g,
    (_, key: string) => String((Object.hasOwn(tokens, key) ? tokens[key] : undefined) ?? (key ? '–' : label)));
  return value.replace(/[{}]/g, brace => brace + brace);
}

function remapWorkspaces(workspaces: unknown) {
  const values = record(workspaces);
  if (!values) return;
  const entries = Object.entries(values);
  if (!entries.length) return;
  // Older configs use output names as keys. Current configs use workspace selectors.
  if (entries.every(([output, items]) => !/^\d+$/.test(output) && /^\w+-\d+$/.test(output) && Array.isArray(items)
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
    const include = (names: unknown): string[] => {
      if (!Array.isArray(names)) return [];
      return names.flatMap(name => {
        if (typeof name !== 'string' || !/^[\w-]+(?:\/[\w-]+)?(?:#[\w-]+)?$/.test(name)) return [];
        const existing = converted.get(name);
        if (existing) return [existing];
        if (converted.size >= 80) return [];
        const [base = '', instance] = name.split('#');
        const kind = moduleAlias.get(base) ?? base;
        const settings = record(bar[name]) ?? (instance ? record(bar[base]) : undefined) ?? {};
        if (Object.keys(settings).some(key => /^(?:exec(?:-|$)|on-|menu-actions$)/.test(key))) notices.add('Commands disabled in ' + name + '.');
        if (kind.startsWith('group/')) {
          converted.set(name, name);
          const children = include(Array.isArray(settings.modules) ? settings.modules.filter(item => typeof item === 'string' && !item.startsWith('group/')) : []);
          const drawer = record(settings.drawer);
          result[name] = { modules: children, orientation: settings.orientation,
            ...(drawer ? { drawer: pickOptions(drawer, new Set(['transition-duration', 'children-class', 'transition-left-to-right', 'click-to-reveal'])) } : {}) };
          return children.length ? [name] : [];
        }
        let target = kind + (instance ? '#' + instance : '');
        if (!nativeModules.has(kind)) {
          target = kind.startsWith('custom/') ? name : 'custom/preview-' + kind.replaceAll('/', '-') + (instance ? '#' + instance : '');
          result[target] = { format: simulatedFormat(name, kind, settings), interval: 1, tooltip: false };
          notices.add('Sample data for ' + name + '.');
          if (!kind.startsWith('custom/')) cssIds.set(kind, 'custom-preview-' + kind.replaceAll('/', '-'));
        } else {
          const options = pickOptions(settings, nativeOptions);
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
      const name = path && localName(path);
      if (name && waybarFileKind(name) === 'style' && Object.hasOwn(validated.files, name)) return css(name);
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
