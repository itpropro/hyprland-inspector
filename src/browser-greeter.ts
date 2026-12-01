import { parse, stringify, TomlError } from 'smol-toml';
import { record } from './appearance';
import { readGreeterCommand, readGreeterSource, setGreeterField, type GreeterSource } from './greeter-config';

interface GreeterGuest {
  write(path: string, text: string | Uint8Array): Promise<void>;
  exec(file: string, args: string[], options?: { input?: string | Uint8Array; env?: Record<string, string> }):
    Promise<{ stdout: string; stderr: string; exitCode: number | null }>;
}

const env = '/usr/bin/env';
const command = ['-i', 'TERM=xterm-256color', 'COLORTERM=truecolor', '/usr/local/bin/tuigreet'];
const sessions = '/home/user/.inspector/sessions';
const preparing = new WeakMap<GreeterGuest, Map<string, Promise<void>>>();

export function compileGreeterSettings(source: GreeterSource) {
  if (!readGreeterSource(source)) throw new Error('Use at most 32 KiB of TOML and 4 KiB for the command line.');
  let config: Record<string, unknown>;
  try {
    config = source.toml.trim() ? { ...parse(source.toml) } : {};
  } catch (error) {
    if (error instanceof TomlError) {
      throw new Error(`Line ${error.line}: ${error.message.split('\n', 1)[0]}`);
    }
    throw error;
  }
  delete config.general;
  delete config.outputs;
  delete config.terminal;
  delete config.power;
  if (record(config.display)) setGreeterField(config, 'display.issue', false);
  if (record(config.session)) {
    setGreeterField(config, 'session.sessions_dirs', []);
    setGreeterField(config, 'session.xsessions_dirs', []);
  }
  const { fields, theme } = readGreeterCommand(source.command);
  for (const [path, value] of fields) setGreeterField(config, path, value);
  return { config, toml: stringify(config), theme };
}

async function prepare(guest: GreeterGuest, source: GreeterSource, runtime: string): Promise<string[]> {
  const { toml, theme } = compileGreeterSettings(source);
  const file = `${runtime}/tuigreet.toml`;
  await guest.write(file, toml);
  const argv = [...command, '--mock', '--config', file, '--sessions', sessions, '--no-xsession-wrapper'];
  if (theme !== undefined) argv.push(`--theme=${theme}`);

  const { stdout, stderr, exitCode } = await guest.exec(env, [...argv, '--debug=/dev/stderr', '--dump-config']);
  if (exitCode !== 0 || !stdout.trim() || stdout.startsWith('# Failed to serialize')) {
    const clean = stderr
      .replace(/^thread .* panicked at [^\n]*\nreader source not set\n(?:note:[^\n]*\n)?/gm, '')
      .replace(/\x1b\[[\d;]*m/g, '')
      .replaceAll(file, 'preview-config.toml')
      .trim();
    const syntax = /^error: .*$/m.exec(clean)?.index;
    const validation = /Config validation failed: ([^\n]+)/.exec(clean)?.[1];
    const diagnostic = syntax !== undefined ? clean.slice(syntax).split(/^\d{4}-\d{2}-\d{2}T/m, 1)[0]?.trim() : undefined;
    throw new Error((diagnostic || validation || clean || 'Tuigreet could not validate this configuration.').slice(0, 4000));
  }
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
