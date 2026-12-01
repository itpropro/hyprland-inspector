import { previewWallpaper } from './companion-config';
import type { PreviewNotice } from './preview-events';

interface CompanionFile { name: string; text: string }
interface ParsedEntry { key: string; value: string; line: number; file: string }
interface ParsedBlock { kind: string; line: number; file: string; entries: ParsedEntry[] }

export interface HyprlockCompileOptions {
  wallpaperPath?: string;
  file?: string;
  companions?: ReadonlyArray<CompanionFile>;
  now?: Date;
}

export interface CompiledHyprlock {
  config: string;
  skipped: Omit<PreviewNotice, 'type'>[];
  needsExtendedFonts: boolean;
  usedFiles: ReadonlySet<string>;
}

const maxBlocks = 64;
const maxSourceDepth = 8;

const builtinRuntimeVars = [
  'FPRINTPROMPT', 'FPRINTFAIL', 'PAMPROMPT', 'PAMFAIL',
  'ATTEMPTS', 'TIME12', 'LAYOUT', 'TIME', 'USER', 'DESC', 'FAIL',
] as const;

const generalKeys = new Set([
  'hide_cursor', 'ignore_empty_input', 'immediate_render',
  'text_trim', 'fail_timeout', 'fractional_scaling',
]);

const animationKeys = new Set(['enabled', 'bezier', 'animation']);

const backgroundKeys = new Set([
  'color', 'blur_passes', 'blur_size', 'noise', 'contrast',
  'brightness', 'vibrancy', 'vibrancy_darkness', 'zindex', 'crossfade_time',
]);

const labelKeys = new Set([
  'text', 'text_align', 'color', 'font_size', 'font_family', 'rotate',
  'position', 'halign', 'valign', 'zindex',
  'shadow_passes', 'shadow_size', 'shadow_color', 'shadow_boost',
]);

const inputFieldKeys = new Set([
  'size', 'outline_thickness', 'dots_size', 'dots_spacing', 'dots_center',
  'dots_rounding', 'dots_text_format', 'outer_color', 'inner_color',
  'font_color', 'font_family', 'fade_on_empty', 'fade_timeout',
  'placeholder_text', 'hide_input', 'hide_input_base_color', 'rounding',
  'check_color', 'fail_color', 'fail_text', 'check_text',
  'capslock_color', 'numlock_color', 'bothlock_color', 'invert_numlock',
  'swap_font_color', 'position', 'halign', 'valign', 'zindex',
  'shadow_passes', 'shadow_size', 'shadow_color', 'shadow_boost',
]);

const shapeKeys = new Set([
  'size', 'color', 'rounding', 'border_size', 'border_color', 'rotate',
  'xray', 'position', 'halign', 'valign', 'zindex',
  'shadow_passes', 'shadow_size', 'shadow_color', 'shadow_boost',
]);

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const weekdaysShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const months = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;
const monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function browserTimezone(now = new Date(), timeZone?: string): string {
  const candidate = timeZone ?? (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ''; }
  })();
  if (candidate && /^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/.test(candidate)) return candidate;
  const offset = now.getTimezoneOffset();
  if (offset === 0) return 'UTC';
  if (offset % 60 === 0) {
    const hours = offset / 60;
    if (hours >= -14 && hours <= 12) return `Etc/GMT${hours > 0 ? `+${hours}` : hours}`;
  }
  return 'UTC';
}

function stripHyprlangComment(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '#') {
      if (raw[i + 1] === '#') {
        out += '##';
        i++;
        continue;
      }
      break;
    }
    out += raw[i];
  }
  return out.trim();
}

function singleLine(value: string): string {
  return value.replace(/[\r\n\0]+/g, ' ').trim();
}

function expandVariables(value: string, variables: ReadonlyMap<string, string>): string {
  if (!variables.size || !value.includes('$')) return value;
  const braced = value.replace(/\$\{([A-Za-z_][\w-]*)\}/g, (whole, key: string) => variables.get(key) ?? whole);
  const keys = [...variables.keys()].sort((a, b) => b.length - a.length);
  let out = '';
  for (let i = 0; i < braced.length; i++) {
    if (braced[i] !== '$') {
      out += braced[i];
      continue;
    }
    const rest = braced.slice(i + 1);
    const builtin = builtinRuntimeVars.find(name =>
      rest.startsWith(name) && !/[A-Za-z0-9_]/.test(rest.charAt(name.length)));
    if (builtin && !variables.has(builtin)) {
      out += '$' + builtin;
      i += builtin.length;
      continue;
    }
    const matched = keys.find(key => rest.startsWith(key));
    if (matched) {
      out += variables.get(matched)!;
      i += matched.length;
    } else {
      out += '$';
    }
  }
  return out;
}

function normalizeRelative(baseFile: string, target: string): string {
  const clean = target.trim().replace(/^['"]|['"]$/g, '')
    .replace(/^(?:~|\$HOME)\/\.config\/hypr\//i, '')
    .replace(/^\.\//, '');
  if (clean.startsWith('/') || clean.startsWith('~')) {
    const afterHypr = /\/hypr\/(.+)$/i.exec(clean)?.[1];
    return afterHypr ?? clean.split('/').at(-1) ?? '';
  }
  const baseDir = baseFile.includes('/') ? baseFile.slice(0, baseFile.lastIndexOf('/')) : '';
  const parts = [...(baseDir ? baseDir.split('/') : []), ...clean.split('/')];
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') { stack.pop(); continue; }
    stack.push(part);
  }
  return stack.join('/');
}

function splitInlineStatements(body: string): string[] {
  const statements: string[] = [];
  let current = '';
  let quote = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body.charAt(i);
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < body.length) {
        current += ch + body.charAt(++i);
      } else {
        if (ch === quote) quote = '';
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ';') {
      if (current.trim()) statements.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

function padNum(n: number, width: number, flag: string): string {
  const s = String(n);
  if (flag === '-') return s;
  if (flag === '_') return s.padStart(width, ' ');
  return s.padStart(width, '0');
}

function applyCaseFlag(text: string, flag: string): string {
  if (flag === '^') return text.toUpperCase();
  if (flag === '#') {
    return [...text].map(c => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('');
  }
  return text;
}

function formatStrftime(format: string, now: Date, utc: boolean): string {
  const year = utc ? now.getUTCFullYear() : now.getFullYear();
  const month = utc ? now.getUTCMonth() : now.getMonth();
  const day = utc ? now.getUTCDate() : now.getDate();
  const weekday = utc ? now.getUTCDay() : now.getDay();
  const hour24 = utc ? now.getUTCHours() : now.getHours();
  const hour12 = hour24 % 12 || 12;
  const minute = utc ? now.getUTCMinutes() : now.getMinutes();
  const second = utc ? now.getUTCSeconds() : now.getSeconds();
  const offsetMin = utc ? 0 : -now.getTimezoneOffset();
  const tzSign = offsetMin >= 0 ? '+' : '-';
  const tzAbs = Math.abs(offsetMin);
  const tzOffset = `${tzSign}${String(Math.floor(tzAbs / 60)).padStart(2, '0')}${String(tzAbs % 60).padStart(2, '0')}`;
  const tzName = utc ? 'UTC' : `UTC${offsetMin === 0 ? '' : `${tzSign}${Math.floor(tzAbs / 60)}`}`;

  let out = '';
  for (let i = 0; i < format.length; i++) {
    if (format[i] !== '%' || i + 1 >= format.length) {
      out += format[i];
      continue;
    }
    let j = i + 1;
    let flag = '';
    if ('-_0^#'.includes(format.charAt(j)) && j + 1 < format.length) {
      flag = format.charAt(j++);
    }
    const spec = format.charAt(j);
    i = j;
    switch (spec) {
      case '%': out += '%'; break;
      case 'Y': out += padNum(year, 4, flag); break;
      case 'y': out += padNum(year % 100, 2, flag); break;
      case 'C': out += padNum(Math.floor(year / 100), 2, flag); break;
      case 'm': out += padNum(month + 1, 2, flag); break;
      case 'B': out += applyCaseFlag(months[month]!, flag); break;
      case 'b':
      case 'h': out += applyCaseFlag(monthsShort[month]!, flag); break;
      case 'd': out += padNum(day, 2, flag); break;
      case 'e': out += padNum(day, 2, flag || '_'); break;
      case 'A': out += applyCaseFlag(weekdays[weekday]!, flag); break;
      case 'a': out += applyCaseFlag(weekdaysShort[weekday]!, flag); break;
      case 'u': out += String(weekday === 0 ? 7 : weekday); break;
      case 'w': out += String(weekday); break;
      case 'H': out += padNum(hour24, 2, flag); break;
      case 'k': out += padNum(hour24, 2, flag || '_'); break;
      case 'I': out += padNum(hour12, 2, flag); break;
      case 'l': out += padNum(hour12, 2, flag || '_'); break;
      case 'M': out += padNum(minute, 2, flag); break;
      case 'S': out += padNum(second, 2, flag); break;
      case 'p': out += applyCaseFlag(hour24 < 12 ? 'AM' : 'PM', flag); break;
      case 'P': out += hour24 < 12 ? 'am' : 'pm'; break;
      case 'R': out += `${padNum(hour24, 2, '')}:${padNum(minute, 2, '')}`; break;
      case 'T':
      case 'X': out += `${padNum(hour24, 2, '')}:${padNum(minute, 2, '')}:${padNum(second, 2, '')}`; break;
      case 'r': out += `${padNum(hour12, 2, '')}:${padNum(minute, 2, '')}:${padNum(second, 2, '')} ${hour24 < 12 ? 'AM' : 'PM'}`; break;
      case 'F': out += `${padNum(year, 4, '')}-${padNum(month + 1, 2, '')}-${padNum(day, 2, '')}`; break;
      case 'D': out += `${padNum(month + 1, 2, '')}/${padNum(day, 2, '')}/${padNum(year % 100, 2, '')}`; break;
      case 'x': out += `${padNum(month + 1, 2, '')}/${padNum(day, 2, '')}/${padNum(year, 4, '')}`; break;
      case 'n': out += '<br/>'; break;
      case 't': out += ' '; break;
      case 'z': out += tzOffset; break;
      case 'Z': out += tzName; break;
      default: out += '%' + flag + spec; break;
    }
  }
  return out;
}

function tokenizeSimpleShell(input: string): string[] | undefined {
  const tokens: string[] = [];
  let token = '';
  let started = false;
  let quote = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input.charAt(i);
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        const next = input.charAt(++i);
        token += '$"`\\'.includes(next) ? next : '\\' + next;
      } else if (ch === quote) {
        quote = '';
      } else {
        token += ch;
      }
      started = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
    } else if (ch === '\\' && i + 1 < input.length) {
      token += input.charAt(++i);
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) tokens.push(token);
      token = '';
      started = false;
    } else if (';&|<>()$`'.includes(ch)) {
      return undefined;
    } else {
      token += ch;
      started = true;
    }
  }
  if (quote) return undefined;
  if (started) tokens.push(token);
  return tokens;
}

function evalDateCall(expr: string, now: Date): string | undefined {
  const tokens = tokenizeSimpleShell(expr.trim());
  if (!tokens?.length) return undefined;
  let index = 0;
  while (index < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index]!)) index++;
  if (tokens[index] !== 'date' && tokens[index] !== '/usr/bin/date' && tokens[index] !== '/bin/date') return undefined;
  index++;
  let utc = false;
  let format: string | undefined;
  for (; index < tokens.length; index++) {
    const arg = tokens[index]!;
    if (arg === '-u' || arg === '--utc' || arg === '--universal') {
      utc = true;
    } else if (arg.startsWith('+')) {
      if (format !== undefined) return undefined;
      format = arg.slice(1);
    } else {
      return undefined;
    }
  }
  const effective = format ?? '%a %b %e %H:%M:%S %Z %Y';
  if (!utc && (effective === '%H:%M' || effective === '%R')) return '$TIME';
  if (!utc && effective === '%I:%M %p') return '$TIME12';
  return formatStrftime(effective, now, utc);
}

function findCommandSubstitutionEnd(input: string, start: number): number {
  let depth = 1;
  let quote = '';
  for (let i = start; i < input.length; i++) {
    const ch = input.charAt(i);
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < input.length) i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '\\' && i + 1 < input.length) {
      i++;
    } else if (ch === '$' && input.charAt(i + 1) === '(') {
      depth++;
      i++;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function evalSubcommand(expr: string, now: Date): string | undefined {
  const trimmed = expr.trim();
  if (!trimmed) return undefined;
  const dateResult = evalDateCall(trimmed, now);
  if (dateResult !== undefined) return dateResult;
  const tokens = tokenizeSimpleShell(trimmed);
  if (!tokens?.length) return undefined;
  if (tokens.length === 1 && tokens[0] === 'whoami') return '$USER';
  if (tokens.length === 2 && tokens[0] === 'id' && tokens[1] === '-un') return '$USER';
  if ((tokens.length === 1 && tokens[0] === 'hostname') || (tokens.length === 2 && tokens[0] === 'uname' && tokens[1] === '-n')) {
    return 'hyprland-inspector';
  }
  return undefined;
}

function evalEchoCall(expr: string, now: Date): string | undefined {
  const match = /^(?:\/bin\/|\/usr\/bin\/)?echo(?:\s+|$)/.exec(expr.trim());
  if (!match) return undefined;
  let rest = expr.trim().slice(match[0].length);
  let interpretEscapes = false;
  while (true) {
    const flag = /^(-[enE]+)(?:\s+|$)/.exec(rest);
    if (!flag) break;
    if (flag[1]!.includes('e')) interpretEscapes = true;
    if (flag[1]!.includes('E')) interpretEscapes = false;
    rest = rest.slice(flag[0].length);
  }
  const parts: string[] = [];
  let part = '';
  let started = false;
  let quote = '';
  for (let i = 0; i < rest.length; i++) {
    const ch = rest.charAt(i);
    if (quote === "'") {
      if (ch === "'") quote = '';
      else part += ch;
      started = true;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = '';
      } else if (ch === '\\' && i + 1 < rest.length) {
        const next = rest.charAt(++i);
        part += '$"`\\'.includes(next) ? next : '\\' + next;
      } else if (ch === '$' && rest.charAt(i + 1) === '(') {
        const end = findCommandSubstitutionEnd(rest, i + 2);
        if (end < 0) return undefined;
        const inner = evalSubcommand(rest.slice(i + 2, end), now);
        if (inner === undefined) return undefined;
        part += inner;
        i = end;
      } else if (ch === '`') {
        const end = rest.indexOf('`', i + 1);
        if (end < 0) return undefined;
        const inner = evalSubcommand(rest.slice(i + 1, end), now);
        if (inner === undefined) return undefined;
        part += inner;
        i = end;
      } else {
        part += ch;
      }
      started = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
    } else if (ch === '\\' && i + 1 < rest.length) {
      part += rest.charAt(++i);
      started = true;
    } else if (ch === '$' && rest.charAt(i + 1) === '(') {
      const end = findCommandSubstitutionEnd(rest, i + 2);
      if (end < 0) return undefined;
      const inner = evalSubcommand(rest.slice(i + 2, end), now);
      if (inner === undefined) return undefined;
      part += inner;
      i = end;
      started = true;
    } else if (ch === '`') {
      const end = rest.indexOf('`', i + 1);
      if (end < 0) return undefined;
      const inner = evalSubcommand(rest.slice(i + 1, end), now);
      if (inner === undefined) return undefined;
      part += inner;
      i = end;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) parts.push(part);
      part = '';
      started = false;
    } else if (';&|<>()'.includes(ch)) {
      return undefined;
    } else {
      part += ch;
      started = true;
    }
  }
  if (quote) return undefined;
  if (started) parts.push(part);
  let text = parts.join(' ');
  if (interpretEscapes) {
    text = text.replace(/\\n/g, '<br/>').replace(/\\t/g, ' ');
  }
  return text;
}

function translateLockCommand(raw: string, now: Date): string | undefined {
  const match = /^cmd\[[^\]]*\]\s*(.+)$/.exec(raw.trim());
  if (!match) return undefined;
  const body = match[1]!.trim();
  return evalEchoCall(body, now) ?? evalSubcommand(body, now);
}

function substitutePreviewPrompts(text: string): string {
  return text
    .replace(/\$PAMPROMPT\b/g, 'Password:')
    .replace(/\$FPRINTPROMPT\b/g, 'Scan fingerprint to unlock');
}

function clampNumericEntry(key: string, value: string): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return value;
  if (key === 'blur_passes') return String(Math.max(0, Math.min(8, Math.round(num))));
  if (key === 'blur_size') return String(Math.max(0, Math.min(32, Math.round(num))));
  return value;
}

function hasExtendedGlyphsOrFonts(config: string): boolean {
  for (const match of config.matchAll(/^[ \t]*font_family[ \t]*=[ \t]*(.+)$/gm)) {
    const family = match[1]?.trim() ?? '';
    if (family && !/^dejavu\b/i.test(family)) return true;
  }
  for (const ch of config) {
    const cp = ch.codePointAt(0) ?? 0;
    if ((cp >= 0xE000 && cp <= 0xF8FF) || cp >= 0xF0000 || (cp >= 0x2600 && cp <= 0x27BF) || (cp >= 0x1F300 && cp <= 0x1FAFF)) {
      return true;
    }
  }
  return false;
}

export function compileHyprlock(text: string, options: HyprlockCompileOptions = {}): CompiledHyprlock {
  const wallpaperPath = options.wallpaperPath ?? previewWallpaper;
  const entryFile = options.file ?? 'hyprlock.conf';
  const now = options.now ?? new Date();
  const files = new Map<string, string>();
  for (const companion of options.companions ?? []) files.set(companion.name, companion.text);
  files.set(entryFile, text);

  const variables = new Map<string, string>();
  const generalEntries = new Map<string, string>();
  const animationEntries: Array<[string, string]> = [];
  const blocks: ParsedBlock[] = [];
  const skipped: Omit<PreviewNotice, 'type'>[] = [];
  const noticed = new Set<string>();
  const noteOnce = (key: string, detail: string, file: string, line: number) => {
    if (noticed.has(key)) return;
    noticed.add(key);
    skipped.push({ detail, location: { file, line } });
  };

  function resolveSource(currentFile: string, rawPath: string): string | undefined {
    const norm = normalizeRelative(currentFile, rawPath);
    if (files.has(norm)) return norm;
    const base = norm.split('/').at(-1) ?? '';
    const byBase = [...files.keys()].filter(name => (name.split('/').at(-1) ?? '') === base);
    return byBase.length === 1 ? byBase[0] : undefined;
  }

  const visited = new Set<string>();

  function parseFile(filename: string, content: string, depth: number) {
    if (depth > maxSourceDepth || visited.has(filename)) return;
    visited.add(filename);
    const scopes: Array<{ kind: string; block?: ParsedBlock; prefix: string }> = [];

    const recordAssignment = (rawName: string, rawValue: string, lineNumber: number) => {
      const name = rawName.trim();
      const value = singleLine(expandVariables(rawValue.trim(), variables));
      if (!name) return;
      if (name.startsWith('$')) {
        const varName = name.slice(1);
        if (varName) variables.set(varName, value);
        return;
      }
      if (!scopes.length) {
        if (name.toLowerCase() === 'source') {
          const target = resolveSource(filename, value);
          if (target) parseFile(target, files.get(target)!, depth + 1);
          else noteOnce(`source:${filename}:${lineNumber}`, `Included file ${value || '(empty)'} is not loaded in the preview.`, filename, lineNumber);
          return;
        }
        const colon = name.indexOf(':');
        if (colon > 0) {
          const section = name.slice(0, colon).toLowerCase();
          const key = name.slice(colon + 1).toLowerCase();
          if (section === 'general' && generalKeys.has(key)) generalEntries.set(key, value);
          else if (section === 'animations' && animationKeys.has(key)) animationEntries.push([key, value]);
          else if (section === 'auth') noteOnce('auth', 'Authentication settings are simulated in the preview.', filename, lineNumber);
        }
        return;
      }
      const top = scopes[0]!;
      const nestedPrefix = scopes.slice(1).map(s => s.prefix).filter(Boolean);
      const key = [...nestedPrefix, name].join(':').toLowerCase();
      if (top.kind === 'general') {
        if (generalKeys.has(key)) generalEntries.set(key, value);
      } else if (top.kind === 'animations') {
        if (animationKeys.has(key)) animationEntries.push([key, value]);
      } else if (top.kind === 'auth') {
        noteOnce('auth', 'Authentication settings are simulated in the preview.', filename, lineNumber);
      } else if (top.block) {
        top.block.entries.push({ key, value, line: lineNumber, file: filename });
      }
    };

    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const lineNumber = i + 1;
      const line = stripHyprlangComment(lines[i]!);
      if (!line) continue;
      if (/^\}[\s,]*$/.test(line)) {
        scopes.pop();
        continue;
      }
      const open = /^([A-Za-z_][\w.:-]*)\s*\{(.*)$/.exec(line);
      if (open) {
        const rawKind = open[1]!.toLowerCase();
        const trailing = open[2]!.trim();
        let block: ParsedBlock | undefined;
        if (!scopes.length && ['background', 'label', 'input-field', 'shape', 'image'].includes(rawKind)) {
          if (blocks.length < maxBlocks) {
            block = { kind: rawKind, line: lineNumber, file: filename, entries: [] };
            blocks.push(block);
          }
        }
        scopes.push({ kind: rawKind, block, prefix: scopes.length ? rawKind : '' });
        if (trailing) {
          const closesHere = trailing.endsWith('}');
          const inner = (closesHere ? trailing.slice(0, -1) : trailing).trim();
          for (const stmt of splitInlineStatements(inner)) {
            const assign = /^([A-Za-z_$][\w$.:-]*)\s*=\s*(.*)$/.exec(stmt);
            if (assign) recordAssignment(assign[1]!, assign[2]!, lineNumber);
          }
          if (closesHere) scopes.pop();
        }
        continue;
      }
      const assign = /^([A-Za-z_$][\w$.:-]*)\s*=\s*(.*)$/.exec(line);
      if (assign) recordAssignment(assign[1]!, assign[2]!, lineNumber);
    }
  }

  parseFile(entryFile, text, 0);

  const sections: string[] = [];

  // 1. general — always enforce disable_screencopy = true and default hide_cursor = true
  const generalLines = [
    `  hide_cursor = ${generalEntries.get('hide_cursor') ?? 'true'}`,
    '  disable_screencopy = true',
  ];
  for (const [key, value] of generalEntries) {
    if (key === 'hide_cursor') continue;
    generalLines.push(`  ${key} = ${value}`);
  }
  sections.push(`general {\n${generalLines.join('\n')}\n}`);

  // 2. auth — always keep simulated browser-preview authentication
  sections.push(`auth {\n  pam:enabled = false\n  fingerprint:enabled = true\n}`);

  // 3. animations — optional user animation overrides
  if (animationEntries.length) {
    sections.push(`animations {\n${animationEntries.map(([k, v]) => `  ${k} = ${v}`).join('\n')}\n}`);
  }

  let hasBackground = false;
  let hasWidget = false;

  for (const block of blocks) {
    if (block.kind === 'image') {
      noteOnce(`image:${block.file}:${block.line}`, 'Image blocks referencing local files are not loaded in the preview.', block.file, block.line);
      continue;
    }

    if (block.kind === 'background') {
      hasBackground = true;
      let pathEntry: ParsedEntry | undefined;
      let hasColor = false;
      const lines: string[] = ['  monitor ='];
      const kept: Array<[string, string]> = [];
      for (const entry of block.entries) {
        if (entry.key === 'monitor') continue;
        if (entry.key === 'path') {
          pathEntry = entry;
          continue;
        }
        if (entry.key === 'reload_cmd') {
          noteOnce('reload_cmd', 'Background reload commands are not executed in the preview.', entry.file, entry.line);
          continue;
        }
        if (entry.key === 'reload_time') continue;
        if (!backgroundKeys.has(entry.key)) continue;
        if (entry.key === 'color') hasColor = true;
        kept.push([entry.key, clampNumericEntry(entry.key, entry.value)]);
      }
      const useWallpaper = pathEntry ? Boolean(pathEntry.value) : !hasColor;
      lines.push(useWallpaper ? `  path = ${wallpaperPath}` : '  path =');
      for (const [k, v] of kept) lines.push(`  ${k} = ${v}`);
      sections.push(`background {\n${lines.join('\n')}\n}`);
      continue;
    }

    if (block.kind === 'label') {
      const lines: string[] = ['  monitor ='];
      let dropBlock = false;
      for (const entry of block.entries) {
        if (entry.key === 'monitor') continue;
        if (entry.key === 'onclick') {
          noteOnce('onclick', 'Click commands are not executed in the preview.', entry.file, entry.line);
          continue;
        }
        if (!labelKeys.has(entry.key)) continue;
        if (entry.key === 'text') {
          let resolved = entry.value;
          if (/^cmd\[/i.test(resolved)) {
            const translated = translateLockCommand(resolved, now);
            if (translated === undefined || /^cmd\[/i.test(translated)) {
              noteOnce(`cmd:${entry.file}:${entry.line}`, 'Shell commands in cmd[...] are not executed in the preview.', entry.file, entry.line);
              dropBlock = true;
              break;
            }
            resolved = translated;
          }
          resolved = substitutePreviewPrompts(resolved);
          if (/^cmd\[/i.test(resolved)) {
            dropBlock = true;
            break;
          }
          lines.push(`  text = ${resolved}`);
          continue;
        }
        lines.push(`  ${entry.key} = ${entry.value}`);
      }
      if (!dropBlock) {
        hasWidget = true;
        sections.push(`label {\n${lines.join('\n')}\n}`);
      }
      continue;
    }

    if (block.kind === 'input-field') {
      const lines: string[] = ['  monitor ='];
      for (const entry of block.entries) {
        if (entry.key === 'monitor' || !inputFieldKeys.has(entry.key)) continue;
        let value = entry.value;
        if (entry.key === 'placeholder_text') {
          if (/^cmd\[/i.test(value)) continue;
          value = substitutePreviewPrompts(value);
        } else if ((entry.key === 'fail_text' || entry.key === 'check_text') && /^cmd\[/i.test(value)) {
          continue;
        }
        lines.push(`  ${entry.key} = ${value}`);
      }
      hasWidget = true;
      sections.push(`input-field {\n${lines.join('\n')}\n}`);
      continue;
    }

    if (block.kind === 'shape') {
      const lines: string[] = ['  monitor ='];
      for (const entry of block.entries) {
        if (entry.key === 'monitor') continue;
        if (entry.key === 'onclick') {
          noteOnce('onclick', 'Click commands are not executed in the preview.', entry.file, entry.line);
          continue;
        }
        if (!shapeKeys.has(entry.key)) continue;
        lines.push(`  ${entry.key} = ${entry.value}`);
      }
      hasWidget = true;
      sections.push(`shape {\n${lines.join('\n')}\n}`);
    }
  }

  if (!hasBackground) {
    sections.splice(2, 0, `background {\n  monitor =\n  path = ${wallpaperPath}\n  blur_passes = 2\n  blur_size = 6\n  brightness = 0.55\n}`);
  }
  if (!hasWidget) {
    sections.push(`label {\n  monitor =\n  text = $TIME\n  font_size = 64\n  position = 0, 0\n  halign = center\n  valign = center\n}`);
  }

  const config = sections.join('\n') + '\n';
  return { config, skipped, needsExtendedFonts: hasExtendedGlyphsOrFonts(config), usedFiles: visited };
}
