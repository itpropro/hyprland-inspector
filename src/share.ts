import { defaults, keys, readAppearance, record, type Appearance } from './appearance';
import { type ConfigSource, maxConfigBytes, readPreviewSource } from './config';
import { readWorkspaceRules, type WorkspaceRule } from './workspaces';
import { readGreeterSource, type GreeterSource } from './greeter-config';
import { readNativeOutput, type NativeOutput } from './native-settings';
import { maxWaybarBytes, readWaybarSource, type WaybarSource } from './waybar-config';
import { readSavedWallpaper, type SavedWallpaper } from './wallpaper';

export const maxPreviewBytes = maxConfigBytes * 2 + maxWaybarBytes * 2 + 80 * 1024;
const maxFragment = 16000;
const prefix = '#preview=';
export type StatusBarChoice = 'off' | 'waybar';
export interface Snapshot {
  version: 1;
  appearance: Appearance;
  source?: ConfigSource;
  workspaceRules?: WorkspaceRule[];
  greeter?: GreeterSource;
  greeterAtBoot?: boolean;
  waybar?: WaybarSource;
  statusBar?: StatusBarChoice;
  wallpaper?: SavedWallpaper;
  output?: NativeOutput;
}

function compactAppearance(appearance: Appearance): Partial<Appearance> {
  const diff: Record<string, unknown> = {};
  for (const key of keys) {
    if (appearance[key] !== defaults[key]) diff[key] = appearance[key];
  }
  return diff as Partial<Appearance>;
}

function encodeBase64Url(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function readSnapshot(raw: string): Snapshot {
  const data = record(JSON.parse(raw));
  const rawAppearance = record(data?.appearance);
  const appearance = rawAppearance ? readAppearance({ ...defaults, ...rawAppearance }) : undefined;
  if (data?.version !== 1 || !appearance) throw new Error('This is not a supported preview file.');
  const source = data.source === undefined ? undefined : readPreviewSource(data.source);
  if (data.source !== undefined && !source) throw new Error('The preview has an invalid config source.');
  const workspaceRules = data.workspaceRules === undefined ? undefined : readWorkspaceRules(data.workspaceRules);
  if (data.workspaceRules !== undefined && !workspaceRules) throw new Error('The preview has invalid workspace rules.');
  const greeter = data.greeter === undefined ? undefined : readGreeterSource(data.greeter);
  if (data.greeter !== undefined && !greeter) throw new Error('The preview has an invalid greeter configuration.');
  const greeterAtBoot = data.greeterAtBoot === undefined ? undefined : typeof data.greeterAtBoot === 'boolean' ? data.greeterAtBoot : null;
  if (greeterAtBoot === null) throw new Error('The preview has an invalid greeter setting.');
  const waybar = data.waybar === undefined ? undefined : readWaybarSource(data.waybar);
  if (data.waybar !== undefined && !waybar) throw new Error('The preview has invalid Waybar files.');
  const statusBar = data.statusBar === undefined ? undefined
    : data.statusBar === 'off' || data.statusBar === 'waybar' ? data.statusBar : null;
  if (statusBar === null) throw new Error('The preview has an invalid status bar setting.');
  const wallpaper = data.wallpaper === undefined ? undefined : readSavedWallpaper(data.wallpaper);
  if (data.wallpaper !== undefined && !wallpaper) throw new Error('The preview has an invalid wallpaper configuration.');
  const output = data.output === undefined ? undefined : readNativeOutput(data.output);
  if (data.output !== undefined && !output) throw new Error('The preview has invalid display settings.');
  return { version: 1, appearance, source, workspaceRules, greeter, greeterAtBoot, waybar, statusBar, wallpaper, output };
}

export function makeRemoteLink(base: string, shareHash: string): string {
  const url = new URL(base);
  url.hash = shareHash;
  return url.href;
}

export async function makeLink(base: string, snapshot: Snapshot): Promise<string> {
  const payload = { ...snapshot, appearance: compactAppearance(snapshot.appearance) };
  const stream = new Blob([JSON.stringify(payload)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  if (bytes.length * 4 / 3 > maxFragment) return '';
  const url = new URL(base);
  url.hash = prefix + encodeBase64Url(bytes);
  return url.href;
}

export async function fromHash(hash: string): Promise<Snapshot | undefined> {
  if (!hash.startsWith(prefix)) return;
  const fragment = hash.slice(prefix.length);
  if (fragment.length > maxFragment || !/^[A-Za-z0-9_-]+$/.test(fragment)) {
    throw new Error('This preview link is invalid.');
  }
  const padded = fragment.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - fragment.length % 4) % 4);
  const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  let total = 0;
  const decoder = new TextDecoder();
  let text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return readSnapshot(text + decoder.decode());
      total += value.byteLength;
      if (total > maxPreviewBytes) throw new Error('This preview exceeds the size limit.');
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function downloadSnapshot(snapshot: Snapshot) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'hyprland-preview.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
