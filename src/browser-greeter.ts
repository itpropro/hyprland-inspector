import { readGreeterCommand, readGreeterSource, type GreeterSource, type GreeterValue } from './greeter-config';

interface GreeterGuest {
  write(path: string, text: string | Uint8Array): Promise<void>;
  exec(file: string, args: string[], options?: { input?: string | Uint8Array; env?: Record<string, string> }):
    Promise<{ stdout: string; stderr: string; exitCode: number | null }>;
}

const env = '/usr/bin/env';
const command = ['-i', 'TERM=xterm-256color', 'COLORTERM=truecolor', '/usr/local/bin/tuigreet'];
const sessions = '/home/user/.inspector/sessions';
const ignoredSections = new Set(['general', 'outputs', 'power', 'terminal']);
const ignoredFields = new Set(['display.issue', 'session.sessions_dirs', 'session.xsessions_dirs']);
const preparing = new WeakMap<GreeterGuest, Map<string, Promise<void>>>();
const tomlKey = /[\w-]+|"[^"\\]*"|'[^']*'/;
const dottedKey = new RegExp(String.raw`(?:${tomlKey.source})(?:[ \t]*\.[ \t]*(?:${tomlKey.source}))*`);
const header = new RegExp(String.raw`^[ \t]*\[\[?[ \t]*(${dottedKey.source})[ \t]*\]\]?[ \t]*(?:#[^\n]*)?\s*$`);
const assignment = new RegExp(String.raw`^[ \t]*(${dottedKey.source})[ \t]*=`);

class GreeterValidationError extends Error {}

function keyName(key: string) {
  return Array.from(key.matchAll(new RegExp(tomlKey.source, 'g')), ([part]) =>
    part.startsWith('"') || part.startsWith("'") ? part.slice(1, -1) : part).join('.');
}

// The guest parses TOML. Splitting whole statements here keeps keys out of
// multiline strings, comments, arrays and inline tables.
function* statements(text: string) {
  let start = 0;
  let quote = '';
  let depth = 0;
  let comment = false;
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (quote) {
      if (char === '\\' && quote.startsWith('"')) i++;
      else if (text.startsWith(quote, i)) {
        i += quote.length - 1;
        if (quote.length === 3) {
          while (text.charAt(i + 1) === quote[0]) i++;
        }
        quote = '';
      }
      continue;
    }
    if (!comment) {
      if (char === '#') comment = true;
      else if (char === "'" || char === '"') {
        const triple = char.repeat(3);
        quote = text.startsWith(triple, i) ? triple : char;
        i += quote.length - 1;
      } else if (char === '[' || char === '{') depth++;
      else if (char === ']' || char === '}') depth--;
    }
    if (char === '\n') {
      comment = false;
      if (depth === 0) {
        yield text.slice(start, i + 1);
        start = i + 1;
      }
    }
  }
  if (start < text.length) yield text.slice(start);
}

function ignore(path: string) {
  return ignoredSections.has(path.split('.')[0] ?? '') || ignoredFields.has(path);
}

function previewToml(toml: string, overrides?: ReadonlyMap<string, GreeterValue>) {
  let section = '';
  return Array.from(statements(toml), statement => {
    const table = header.exec(statement)?.[1];
    const match = assignment.exec(statement);
    const key = match?.[1];
    if (table) section = keyName(table);
    const path = [section, key && keyName(key)].filter(Boolean).join('.');
    if (ignore(path)) return statement.replace(/[^\r\n]/g, ' ');
    const value = overrides?.get(path);
    if (match && value !== undefined) {
      return match[0] + ' ' + tomlValue(value) + (statement.match(/\r?\n/g) ?? []).join('');
    }
    return statement;
  }).join('');
}

function tomlValue(value: GreeterValue) {
  return JSON.stringify(value).replaceAll('\u007f', '\\u007F');
}

function applyCommand(canonical: string, fields: ReadonlyMap<string, GreeterValue>) {
  const sections = new Map<string, Map<string, string>>();
  let section = '';
  for (const statement of statements(previewToml(canonical))) {
    const table = header.exec(statement)?.[1];
    const key = assignment.exec(statement)?.[1];
    if (table) section = table;
    else if (key) {
      const members = sections.get(section) ?? new Map<string, string>();
      members.set(key, statement.trimEnd());
      sections.set(section, members);
    }
  }
  for (const [path, value] of fields) {
    const split = path.lastIndexOf('.');
    const name = path.slice(0, split);
    const key = path.slice(split + 1);
    const members = sections.get(name) ?? new Map<string, string>();
    members.set(key, `${key} = ${tomlValue(value)}`);
    sections.set(name, members);
  }
  return Array.from(sections, ([name, members]) =>
    [name && `[${name}]`, ...members.values()].filter(Boolean).join('\n')).join('\n\n') + '\n';
}

async function dump(guest: GreeterGuest, argv: string[], file: string, diagnosticName: string) {
  const { stdout, stderr, exitCode } = await guest.exec(env, [...argv, '--debug=/dev/stderr', '--dump-config']);
  if (exitCode === 0 && stdout.trim() && !stdout.startsWith('# Failed to serialize')) return stdout;
  const clean = stderr
    .replace(/^thread .* panicked at [^\n]*\nreader source not set\n(?:note:[^\n]*\n)?/gm, '')
    .replace(/\x1b\[[\d;]*m/g, '')
    .replaceAll(file, diagnosticName)
    .trim();
  const syntax = /^error: .*$/m.exec(clean)?.index;
  const validation = /Config validation failed: ([^\n]+)/.exec(clean)?.[1];
  const diagnostic = syntax !== undefined ? clean.slice(syntax).split(/^\d{4}-\d{2}-\d{2}T/m, 1)[0]?.trim() : undefined;
  const line = diagnosticName === 'config.toml' ? /config\.toml:(\d+):\d+/.exec(diagnostic ?? '')?.[1] : undefined;
  const unable = 'Tuigreet could not validate this configuration.';
  if (!diagnostic && (validation || !clean)) throw new GreeterValidationError((validation || unable).slice(0, 4000));
  const message = diagnostic || clean;
  throw new Error((line ? `Line ${line}: ${message}` : message).slice(0, 4000));
}

async function prepare(guest: GreeterGuest, source: GreeterSource, runtime: string): Promise<string[]> {
  if (!readGreeterSource(source)) throw new Error('Use at most 32 KiB of TOML and 4 KiB for the command line.');
  const { fields, theme } = readGreeterCommand(source.command);
  const args = (path: string) => [...command, '--mock', '--config', path, '--sessions', sessions, '--no-xsession-wrapper'];
  let canonical = '';
  if (source.toml.trim()) {
    const input = `${runtime}/tuigreet-source.toml`;
    const toml = previewToml(source.toml, fields);
    if (toml !== source.toml) {
      // Validate the unmodified syntax through a pipe before dropping settings.
      await guest.write(input, source.toml);
      await dump(guest, args(input), input, 'config.toml').catch(error => {
        if (!(error instanceof GreeterValidationError)) throw error;
      });
    }
    await guest.write(input, toml);
    try {
      canonical = await dump(guest, args(input), input, 'config.toml');
    } catch (error) {
      if (!(error instanceof GreeterValidationError) || !fields.size) throw error;
      // An option such as --remember can satisfy a dependency in the TOML.
      await guest.write(input, applyCommand(toml, fields));
      canonical = await dump(guest, args(input), input, 'config.toml').catch(() => { throw error; });
    }
  }
  const file = `${runtime}/tuigreet.toml`;
  await guest.write(file, applyCommand(canonical, fields));
  const argv = args(file);
  if (theme !== undefined) argv.push(`--theme=${theme}`);
  await dump(guest, argv, file, 'preview-config.toml');
  return [env, ...argv, `--debug=${runtime}/tuigreet.log`];
}

export function prepareBrowserGreeter(guest: GreeterGuest, source: GreeterSource, runtime: string): Promise<string[]> {
  const checks = preparing.get(guest) ?? new Map<string, Promise<void>>();
  preparing.set(guest, checks);
  const pending = (checks.get(runtime) ?? Promise.resolve()).then(() => prepare(guest, source, runtime));
  const complete = pending.then(() => {}, () => {});
  checks.set(runtime, complete);
  return pending.finally(() => {
    if (checks.get(runtime) === complete) checks.delete(runtime);
  });
}
