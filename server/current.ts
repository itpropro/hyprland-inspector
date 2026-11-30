import { readFile, readlink, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { keys, options, fromOptions, record } from '../src/appearance';
import { maxConfigBytes, type ConfigSource } from '../src/config';

export async function hyprctl(args: string[], env = process.env): Promise<string> {
  const cmd = Bun.which('hyprctl');
  if (!cmd) throw new Error('Install hyprctl to inspect a Hyprland session.');
  const child = Bun.spawn([cmd, ...args], { env, stdout: 'pipe', stderr: 'ignore', signal: AbortSignal.timeout(2500) });
  const output = await new Response(child.stdout).text();
  if (await child.exited !== 0) throw new Error('Could not reach Hyprland through hyprctl.');
  return output.trim();
}

interface Instance { pid: number; instance: string; wl_socket: string }

export async function instances(env = process.env): Promise<Instance[]> {
  const output = await hyprctl(['-j', 'instances'], env);
  // Some versions print only the closing bracket when the instance list is empty.
  if (!output || output === ']') return [];
  const data: unknown = JSON.parse(output);
  if (!Array.isArray(data)) return [];
  return data.flatMap((entry: unknown) => {
    const current = record(entry);
    if (typeof current?.pid !== 'number' || typeof current.instance !== 'string'
      || typeof current.wl_socket !== 'string') return [];
    return [{ pid: current.pid, instance: current.instance, wl_socket: current.wl_socket }];
  });
}

async function findSource(pid: number, luaFirst: boolean, luaOnly: boolean): Promise<(ConfigSource & { name: string }) | undefined> {
  const [command, processEnv, workingDir] = await Promise.all([
    readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => ''),
    readFile(`/proc/${pid}/environ`, 'utf8').catch(() => ''),
    readlink(`/proc/${pid}/cwd`).catch(() => ''),
  ]);
  const args = command.split('\0');
  const index = args.findIndex((arg) => arg === '-c' || arg === '--config');
  const exported = (key: string) => processEnv.split('\0').find((entry) => entry.startsWith(key + '='))?.slice(key.length + 1);
  const explicit = (index >= 0 ? args[index + 1] : undefined) || exported('HYPRLAND_CONFIG');
  const home = exported('HOME') || process.env.HOME || '.';
  const xdg = exported('XDG_CONFIG_HOME') || resolve(home, '.config');
  const directories = (exported('XDG_CONFIG_DIRS') || '/etc/xdg').split(':').filter(Boolean);
  const formats = luaOnly ? ['lua'] : luaFirst ? ['lua', 'conf'] : ['conf'];
  const candidates = explicit ? [resolve(workingDir, explicit)]
    : formats.flatMap((format) => [xdg, ...directories].map((dir) => resolve(dir, `hypr/hyprland.${format}`)));

  for (const path of candidates) {
    const metadata = await stat(path).catch(() => undefined);
    if (!metadata?.isFile() || metadata.size > maxConfigBytes) continue;
    const text = await readFile(path, 'utf8').catch(() => undefined);
    if (text === undefined) continue;
    if (new TextEncoder().encode(text).length > maxConfigBytes) continue;
    return { format: luaOnly || path.endsWith('.lua') ? 'lua' : 'conf', name: path.split('/').at(-1) ?? 'Config', text };
  }
}

export async function currentInstance() {
  const available = await instances();
  const signature = process.env.HYPRLAND_INSTANCE_SIGNATURE;
  const current = signature ? available.find((item) => item.instance === signature)
    : available.length === 1 ? available[0] : undefined;
  if (!current) throw new Error(available.length > 1
    ? 'Start the inspector from the Hyprland session you want to inspect.'
    : 'No running Hyprland session was found. Open a config file to preview it instead.');
  return current;
}

export async function inspectCurrent() {
  const current = await currentInstance();
  const cmd = (args: string[]) => hyprctl(['-i', current.instance, ...args]);
  const version = record(JSON.parse(await cmd(['-j', 'version'])))?.version;
  const [major, minor] = typeof version === 'string' ? version.split('.').map(Number) : [];
  const luaFirst = (major ?? 0) > 0 || (minor ?? 0) >= 55;
  const luaOnly = (major ?? 0) > 0 || (minor ?? 0) >= 57;

  const [entries, source, errors] = await Promise.all([
    Promise.all(keys.map(async (key): Promise<[string, unknown]> => {
      const { path } = options[key];
      const names = luaFirst ? [path, path.replaceAll('.', ':')] : [path.replaceAll('.', ':'), path];
      for (const name of names) {
        try {
          const value = record(JSON.parse(await cmd(['-j', 'getoption', name])));
          if (value) return [path, value.float ?? value.int ?? value.bool ?? value.gradient ?? value.css ?? value.custom ?? value.str];
        } catch {
          // The other config manager uses a different option separator.
        }
      }
      return [path, undefined];
    })),
    findSource(current.pid, luaFirst, luaOnly),
    cmd(['configerrors']).catch(() => ''),
  ]);

  const { appearance, found } = fromOptions(new Map(entries));
  if (!found.length) throw new Error('Hyprland returned no supported appearance settings.');
  return { appearance, source, version: typeof version === 'string' ? version : undefined, found, errors: errors.slice(0, 6000) };
}
