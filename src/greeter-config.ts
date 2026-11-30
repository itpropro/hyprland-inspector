import { record } from './appearance';

export interface GreeterSource { toml: string; command: string }

export function readGreeterSource(raw: unknown): GreeterSource | undefined {
  const { toml, command } = record(raw) ?? {};
  if (typeof toml !== 'string' || typeof command !== 'string') return;
  const encoder = new TextEncoder();
  if (encoder.encode(toml).length > 32 * 1024 || encoder.encode(command).length > 4 * 1024) return;
  return { toml, command };
}

function words(line: string): string[] {
  const tokens: string[] = [];
  let token = '';
  let started = false;
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const char = line.charAt(i);
    if (char === '\\' && quote !== "'") {
      const next = line.charAt(++i);
      if (!next) throw new Error('Incomplete escape in the tuigreet command.');
      if (next === '\n') continue;
      token += quote === '"' && !'$"`\\'.includes(next) ? '\\' + next : next;
      started = true;
    } else if (quote) {
      if (char === quote) quote = '';
      else token += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) tokens.push(token);
      token = '';
      started = false;
    } else {
      if (';&|<>()'.includes(char)) throw new Error('Enter one tuigreet command without shell operators.');
      token += char;
      started = true;
    }
  }
  if (quote) throw new Error('Unclosed quote in the tuigreet command.');
  if (started) tokens.push(token);
  return tokens;
}

const aliases: ReadonlyMap<string, string> = new Map([
  ['d', 'debug'], ['c', 'cmd'], ['s', 'sessions'], ['x', 'xsessions'], ['w', 'width'],
  ['i', 'issue'], ['g', 'greeting'], ['t', 'time'], ['b', 'battery'], ['u', 'user'],
  ['r', 'remember'],
]);

// Explicit --config in tuigreet 0.11.1 skips its own merge step.
const toggles: ReadonlyMap<string, string> = new Map([
  ['title', 'display.show_title'], ['time', 'display.show_time'], ['battery', 'display.battery'],
  ['remember', 'remember.username'], ['remember-session', 'remember.session'],
  ['remember-user-session', 'remember.user_session'], ['user-menu', 'user_menu.enabled'],
]);
const strings: ReadonlyMap<string, string> = new Map([
  ['cmd', 'session.command'], ['session-wrapper', 'session.session_wrapper'], ['xsession-wrapper', 'session.xsession_wrapper'],
  ['greeting', 'display.greeting'], ['custom-title', 'display.custom_title'], ['time-format', 'display.time_format'],
  ['greet-align', 'display.align_greeting'], ['user', 'remember.default_user'],
  ['asterisks-char', 'secret.characters'], ['background', 'background.kind'],
]);
const integers: ReadonlyMap<string, string> = new Map([
  ['width', 'layout.width'], ['window-padding', 'layout.window_padding'],
  ['container-padding', 'layout.container_padding'], ['prompt-padding', 'layout.prompt_padding'],
  ['user-menu-min-uid', 'user_menu.min_uid'], ['user-menu-max-uid', 'user_menu.max_uid'],
  ['kb-command', 'keybindings.command'], ['kb-sessions', 'keybindings.sessions'],
  ['kb-power', 'keybindings.power'], ['kb-background', 'keybindings.background'],
  ['background-fps', 'background.fps'], ['doom-height', 'background.doom.height'], ['doom-spread', 'background.doom.spread'],
]);
const grouped: ReadonlyMap<string, readonly string[]> = new Map([
  ['doom-colors', ['background.doom.top_color', 'background.doom.middle_color', 'background.doom.bottom_color']],
  ['matrix-colors', ['background.matrix.head_color', 'background.matrix.bright_color', 'background.matrix.dim_color']],
  ['matrix-length', ['background.matrix.min_length', 'background.matrix.max_length']],
  ['matrix-speed', ['background.matrix.min_speed', 'background.matrix.max_speed']],
]);
const ignoredFlags = new Set(['mock', 'issue', 'no-config', 'no-xsession-wrapper', 'power-no-setsid']);
const ignoredValues = new Set(['config', 'sessions', 'xsessions', 'power-shutdown', 'power-reboot']);

export function setGreeterField(config: Record<string, unknown>, path: string, value: unknown) {
  const keys = path.split('.');
  const field = keys.pop()!;
  let section = config;
  for (const key of keys) {
    const table = record(section[key]) ?? {};
    section[key] = table;
    section = table;
  }
  section[field] = value;
}

export type GreeterValue = string | number | boolean | string[];

export function readGreeterCommand(command: string) {
  const fields = new Map<string, GreeterValue>();
  const args = words(command);
  if (args[0] && !args[0].startsWith('-')) {
    if (args.shift()?.replace(/\/+$/, '').split('/').at(-1) !== 'tuigreet') throw new Error('The command must start with tuigreet.');
  }
  const env: string[] = [];
  let theme: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]!;
    const long = flag.startsWith('--');
    const equals = long ? flag.indexOf('=') : -1;
    const name = long ? flag.slice(2, equals < 0 ? undefined : equals) : aliases.get(flag.charAt(1));
    const attached = equals >= 0 ? flag.slice(equals + 1) : !long && flag.length > 2 ? flag.slice(2) : undefined;
    if (!name || !flag.startsWith('-')) throw new Error(`Unsupported tuigreet option ${flag}.`);

    if (name === 'debug') {
      if (attached === undefined && args[i + 1] && !args[i + 1]!.startsWith('-')) i++;
      continue;
    }
    const toggle = toggles.get(name);
    if (toggle || ignoredFlags.has(name) || name === 'asterisks') {
      if (attached !== undefined) throw new Error(`--${name} does not take a value.`);
      if (toggle) fields.set(toggle, true);
      if (name === 'asterisks') fields.set('secret.mode', 'characters');
      continue;
    }

    const string = strings.get(name);
    const integer = integers.get(name);
    const group = grouped.get(name);
    if (!(string || integer || group || ignoredValues.has(name) || name === 'env' || name === 'theme')) {
      throw new Error(`Unsupported tuigreet option ${flag}.`);
    }
    const value = attached ?? args[++i];
    if (value === undefined || (attached === undefined && value.startsWith('-'))) throw new Error(`--${name} needs a value.`);
    if (ignoredValues.has(name)) continue;
    if (name === 'theme') theme = value;
    else if (name === 'env') {
      if (!value.includes('=')) throw new Error('--env needs KEY=VALUE.');
      env.push(value);
    } else if (string) fields.set(string, value);
    else if (integer) fields.set(integer, decimal(value, name));
    else if (group) {
      const parts = value.split(',').map((part) => part.trim());
      if (parts.length !== group.length || parts.includes('')) throw new Error(`Invalid value for --${name}.`);
      for (const [index, path] of group.entries()) {
        const part = parts[index]!;
        fields.set(path, name.endsWith('-colors') ? part : decimal(part, name, name === 'matrix-speed'));
      }
    }
  }
  if (env.length) fields.set('session.environments', env);
  return { fields, theme };
}

function decimal(value: string, name: string, fractional = false) {
  const pattern = fractional ? /^\d*(?:\.\d+)?$/ : /^\d+$/;
  const number = Number(value);
  if (!pattern.test(value) || !value || !Number.isFinite(number) || (!fractional && !Number.isSafeInteger(number))) {
    throw new Error(`Invalid number for --${name}.`);
  }
  return number;
}
