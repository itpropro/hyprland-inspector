import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { record } from '../src/appearance';
import { readGreeterCommand, setGreeterField, type GreeterSource } from '../src/greeter-config';

export { readGreeterSource, type GreeterSource } from '../src/greeter-config';

export function greeterSettings(source: GreeterSource) {
  const config = record(Bun.TOML.parse(source.toml)) ?? {};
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
  return { config, theme };
}

export async function prepareGreeter(binary: string, runtime: string, sessions: string, source: GreeterSource): Promise<string[]> {
  let settings: ReturnType<typeof greeterSettings>;
  try {
    settings = greeterSettings(source);
  } catch (error) {
    if (error instanceof SyntaxError) {
      // The TOML loader includes input positions that Bun.TOML.parse omits.
      const file = 'config.toml';
      const { logs } = await Bun.build({ entrypoints: [file], files: { [file]: source.toml }, throw: false });
      const diagnostic = logs.find(log => log instanceof BuildMessage && log.position);
      if (diagnostic instanceof BuildMessage && diagnostic.position) {
        throw new Error(`Line ${diagnostic.position.line}: ${diagnostic.message}`);
      }
    }
    throw error;
  }
  const { config, theme } = settings;
  const configPath = join(runtime, 'tuigreet.toml');
  const checkLog = join(runtime, 'tuigreet-check.log');
  await writeFile(configPath, Bun.TOML.stringify(config));
  const argv = ['--mock', '--config', configPath, '--sessions', sessions, '--no-xsession-wrapper'];
  if (theme !== undefined) argv.push(`--theme=${theme}`);

  const child = Bun.spawn([binary, ...argv, `--debug=${checkLog}`, '--dump-config'], {
    env: { TERM: 'xterm-256color', COLORTERM: 'truecolor' },
    stdin: 'ignore', stdout: 'ignore', stderr: 'pipe', signal: AbortSignal.timeout(3000),
  });
  const [exitCode, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (exitCode !== 0) {
    const diagnostic = stderr
      .replace(/^thread .* panicked at [^\n]*\nreader source not set\n(?:note:[^\n]*\n)?/gm, '')
      .replace(/\x1b\[[\d;]*m/g, '')
      .replaceAll(configPath, 'preview-config.toml').trim();
    const log = await Bun.file(checkLog).text().catch(() => '');
    const validation = log.match(/Config validation failed: ([^\n]+)/)?.[1]?.replace(/\x1b\[[\d;]*m/g, '');
    throw new Error((diagnostic || validation || 'Tuigreet could not validate this configuration.').slice(0, 4000));
  }
  return [...argv, `--debug=${join(runtime, 'tuigreet.log')}`];
}
