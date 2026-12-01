import { defaults, record, sample, utf8Length, type Appearance } from './appearance';
import { configBytes, inspectSource, isConfigFilename, maxConfigBytes, readPreviewSource, type ConfigFormat, type ConfigSource } from './config';
import { readGreeterSource, type GreeterSource } from './greeter-config';
import { readNativeOutput, type NativeOutput } from './native-settings';
import { maxPreviewBytes, readSnapshot, type StatusBarChoice } from './share';
import { waybarDefaults } from './status-bars';
import { compileWaybar, maxWaybarBytes, maxWaybarFiles, readWaybarSource, waybarFileKind, waybarReferences, type WaybarSource } from './waybar-config';
import type { SavedWallpaper } from './wallpaper';
import type { WorkspaceRule } from './workspaces';

export interface RemoteSessionParams {
  output?: NativeOutput;
  greeterAtBoot?: boolean;
  statusBar?: StatusBarChoice;
}

export type RemoteRef =
  | ({ kind: 'gh'; owner: string; repo: string; ref?: string; path?: string } & RemoteSessionParams)
  | ({ kind: 'gist'; id: string } & RemoteSessionParams)
  | ({ kind: 'url'; url: string } & RemoteSessionParams);

export interface RemoteImportResult {
  name: string;
  appearance: Appearance;
  source?: ConfigSource;
  waybar?: WaybarSource;
  statusBar?: StatusBarChoice;
  greeter?: GreeterSource;
  greeterAtBoot?: boolean;
  wallpaper?: SavedWallpaper;
  output?: NativeOutput;
  workspaceRules?: WorkspaceRule[];
  isSnapshot?: boolean;
  shareHash: string;
  warnings: string[];
}

const ghSegment = /^[A-Za-z0-9._-]+$/;
const ghRefPattern = /^[A-Za-z0-9._/-]{1,128}$/;
const gistIdPattern = /^[a-f0-9]{16,64}$/i;
const ignoredSegments = /^(?:templates?|backups?|old|archive|examples?|docs?|tests?|\.git|node_modules)$/i;
const companionPattern = /^hypr(?:lock|paper)(?:-[a-z0-9._-]+)?\.conf$/i;
const ignoredHyprConf = /^hypr(?:idle|sunset|cursor)(?:-[a-z0-9._-]+)?\.conf$/i;

function cleanSubpath(raw: string | undefined) {
  if (!raw) return undefined;
  const trimmed = raw.replace(/^\/+|\/+$/g, '');
  if (!trimmed) return undefined;
  const parts = trimmed.split('/');
  if (parts.some(seg => !seg || seg === '.' || seg === '..' || seg.includes('\\'))) return undefined;
  return trimmed;
}

function validGhPart(value: string | undefined): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 100 && ghSegment.test(value) && value !== '.' && value !== '..';
}

function validGhRef(value: string | undefined): value is string {
  return typeof value === 'string' && ghRefPattern.test(value) && !value.includes('..') && !value.startsWith('/') && !value.endsWith('/');
}

export function formatOutputParam(output: NativeOutput): string {
  return output.scale === 1 ? `${output.width}x${output.height}` : `${output.width}x${output.height}@${output.scale}`;
}

export function parseOutputParam(value: string | undefined): NativeOutput | undefined {
  if (!value) return;
  const match = /^(\d{3,4})x(\d{3,4})(?:@(\d+(?:\.\d+)?))?$/i.exec(value.trim());
  if (!match) return;
  return readNativeOutput({
    width: Number(match[1]),
    height: Number(match[2]),
    scale: match[3] ? Number(match[3]) : 1,
  });
}

function parseBoolParam(value: string | undefined): boolean | undefined {
  if (!value) return;
  const normalized = value.trim().toLowerCase();
  if (normalized === '1' || normalized === 'true' || normalized === 'on') return true;
  if (normalized === '0' || normalized === 'false' || normalized === 'off') return false;
}

function parseBarParam(value: string | undefined): StatusBarChoice | undefined {
  if (!value) return;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'waybar' || normalized === 'off') return normalized;
}

function formatSessionSuffix(session: RemoteSessionParams): string {
  const parts: string[] = [];
  if (session.output) parts.push(`output=${formatOutputParam(session.output)}`);
  if (session.greeterAtBoot !== undefined) parts.push(`greeter=${session.greeterAtBoot ? '1' : '0'}`);
  if (session.statusBar) parts.push(`bar=${session.statusBar}`);
  return parts.length ? '&' + parts.join('&') : '';
}

export function stripRemoteHashParams(shareHash: string): string {
  const amp = shareHash.indexOf('&');
  return amp < 0 ? shareHash : shareHash.slice(0, amp);
}

export function withRemoteHashSession(shareHash: string, session: RemoteSessionParams): string {
  return stripRemoteHashParams(shareHash) + formatSessionSuffix(session);
}

export function formatRemoteHash(ref: RemoteRef): string {
  const suffix = formatSessionSuffix(ref);
  if (ref.kind === 'gist') return '#gist=' + ref.id + suffix;
  if (ref.kind === 'url') return '#url=' + encodeURIComponent(ref.url) + suffix;
  const base = `${ref.owner}/${ref.repo}` + (ref.ref ? `@${ref.ref}` : '');
  return '#gh=' + (ref.path ? `${base}/${ref.path}` : base) + suffix;
}

export function parseRemoteHash(hash: string): RemoteRef | undefined {
  const amp = hash.indexOf('&');
  const base = amp < 0 ? hash : hash.slice(0, amp);
  const params = amp < 0 ? undefined : new URLSearchParams(hash.slice(amp + 1));
  const output = parseOutputParam(params?.get('output') ?? undefined);
  const greeterAtBoot = parseBoolParam(params?.get('greeter') ?? undefined);
  const statusBar = parseBarParam(params?.get('bar') ?? undefined);
  let parsed: RemoteRef | undefined;
  if (base.startsWith('#gh=')) parsed = parseGhSpec(decodeURIComponent(base.slice(4)));
  else if (base.startsWith('#gist=')) {
    const id = base.slice(6).trim();
    parsed = gistIdPattern.test(id) ? { kind: 'gist', id } : undefined;
  } else if (base.startsWith('#url=')) {
    try {
      const url = new URL(decodeURIComponent(base.slice(5).trim()));
      parsed = url.protocol === 'https:' ? { kind: 'url', url: url.href } : undefined;
    } catch {
      parsed = undefined;
    }
  }
  if (!parsed) return;
  return {
    ...parsed,
    ...(output ? { output } : {}),
    ...(greeterAtBoot !== undefined ? { greeterAtBoot } : {}),
    ...(statusBar ? { statusBar } : {}),
  };
}

function parseGhSpec(spec: string): RemoteRef | undefined {
  const trimmed = spec.trim().replace(/^\/+|\/+$/g, '');
  const [owner, repoPart, ...rest] = trimmed.split('/');
  if (!validGhPart(owner) || !repoPart) return;
  const at = repoPart.indexOf('@');
  const repo = (at >= 0 ? repoPart.slice(0, at) : repoPart).replace(/\.git$/i, '');
  const ref = at >= 0 ? repoPart.slice(at + 1) : undefined;
  if (!validGhPart(repo)) return;
  if (ref !== undefined && !validGhRef(ref)) return;
  const path = rest.length ? cleanSubpath(rest.join('/')) : undefined;
  if (rest.length && !path) return;
  return { kind: 'gh', owner, repo, ...(ref ? { ref } : {}), ...(path ? { path } : {}) };
}

export function parseRemoteInput(input: string): RemoteRef | undefined {
  const trimmed = input.trim();
  if (!trimmed) return;
  if (trimmed.startsWith('#')) return parseRemoteHash(trimmed);
  if (trimmed.startsWith('gist:')) {
    const id = trimmed.slice(5).trim();
    return gistIdPattern.test(id) ? { kind: 'gist', id } : undefined;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    let url: URL;
    try { url = new URL(trimmed); } catch { return; }
    if (url.protocol !== 'https:') return;
    if (url.hash && parseRemoteHash(url.hash)) return parseRemoteHash(url.hash);
    const host = url.hostname.toLowerCase();
    const segs = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (host === 'github.com' || host === 'www.github.com') {
      const [owner, rawRepo, mode, ref, ...rest] = segs;
      const repo = rawRepo?.replace(/\.git$/i, '');
      if (!validGhPart(owner) || !validGhPart(repo)) return;
      if ((mode === 'tree' || mode === 'blob') && validGhRef(ref)) {
        const path = rest.length ? cleanSubpath(rest.join('/')) : undefined;
        return { kind: 'gh', owner, repo, ref, ...(path ? { path } : {}) };
      }
      return { kind: 'gh', owner, repo };
    }
    if (host === 'raw.githubusercontent.com') {
      const [owner, repo, ref, ...rest] = segs;
      const path = cleanSubpath(rest.join('/'));
      if (!validGhPart(owner) || !validGhPart(repo) || !validGhRef(ref) || !path) return;
      return { kind: 'gh', owner, repo, ref, path };
    }
    if (host === 'gist.github.com' || host === 'gist.githubusercontent.com') {
      const id = segs.find(seg => gistIdPattern.test(seg));
      return id ? { kind: 'gist', id } : undefined;
    }
    return { kind: 'url', url: url.href };
  }
  if (gistIdPattern.test(trimmed)) return { kind: 'gist', id: trimmed };
  return parseGhSpec(trimmed);
}

interface TreeBlob { path: string; mode: string; size: number }

function dirOf(path: string) {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

function baseOf(path: string) {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? path : path.slice(slash + 1);
}

function relTo(dir: string, path: string) {
  if (!dir) return path;
  return path.startsWith(dir + '/') ? path.slice(dir.length + 1) : undefined;
}

function isIgnoredPath(path: string) {
  return path.split('/').some(seg => ignoredSegments.test(seg)) || /\.(?:bak|orig|old|new|sample|example)$/i.test(path);
}

function resolveSymlinkTarget(linkPath: string, rawTarget: string, allBlobs: ReadonlyMap<string, TreeBlob>): TreeBlob | undefined {
  const target = rawTarget.trim().replace(/^\.\//, '');
  if (!target || target.includes('\n')) return;
  if (!target.startsWith('/') && !target.startsWith('~')) {
    const baseDir = dirOf(linkPath);
    const stack: string[] = [];
    for (const part of [...(baseDir ? baseDir.split('/') : []), ...target.split('/')]) {
      if (!part || part === '.') continue;
      if (part === '..') { stack.pop(); continue; }
      stack.push(part);
    }
    const joined = stack.join('/');
    if (allBlobs.has(joined)) return allBlobs.get(joined);
  }
  // Match absolute dotfiles symlinks (e.g. /home/user/.config/waybar/configs/custom) by longest path suffix.
  const parts = target.split('/').filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const suffix = parts.slice(i).join('/');
    if (allBlobs.has(suffix)) return allBlobs.get(suffix);
    for (const [candidate, blob] of allBlobs) {
      if (candidate.endsWith('/' + suffix)) return blob;
    }
  }
}

async function fetchText(url: string, limit: number, fetchFn: typeof fetch, signal?: AbortSignal): Promise<string> {
  const response = await fetchFn(url, { mode: 'cors', signal });
  if (!response.ok) {
    if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
      throw new Error('GitHub API rate limit reached (60/hour). Try again shortly or use a direct raw URL.');
    }
    throw new Error(`Could not fetch ${url} (${response.status}).`);
  }
  const len = Number(response.headers.get('content-length') || 0);
  if (len > limit) throw new Error('The remote file exceeds the preview size limit.');
  const text = await response.text();
  if (utf8Length(text) > limit) throw new Error('The remote file exceeds the preview size limit.');
  return text;
}

function scoreHyprEntry(path: string) {
  const base = baseOf(path).toLowerCase();
  const dir = dirOf(path).toLowerCase();
  const depth = path.split('/').length;
  let score = 0;
  if (!isIgnoredPath(path)) score += 100;
  if (base === 'hyprland.lua') score += 45;
  else if (base === 'hyprland.conf') score += 20;
  if (/(?:^|\/)(?:\.config\/|config\/)?hypr(?:land)?$/.test(dir)) score += 30;
  if (dir.includes('.config/')) score += 10;
  return score - depth;
}

function scoreWaybarDir(dir: string, hyprDir: string) {
  let score = 0;
  if (!isIgnoredPath(dir)) score += 100;
  const parent = dirOf(hyprDir);
  if (hyprDir && dirOf(dir) === parent) score += 60;
  if (/(?:^|\/)waybar$/i.test(dir)) score += 30;
  if (dir.includes('.config/')) score += 10;
  return score - dir.split('/').length;
}

function joinNormalized(baseDir: string, relPath: string): string | undefined {
  const clean = relPath.trim().replace(/^['"]|['"]$/g, '');
  if (!clean) return undefined;
  const parts = [...(baseDir ? baseDir.split('/') : []), ...clean.split('/')];
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!stack.length) return undefined;
      stack.pop();
      continue;
    }
    stack.push(part);
  }
  return stack.length ? stack.join('/') : undefined;
}

async function readBlobFollowingSymlink(
  blob: TreeBlob,
  rawBase: string,
  allBlobs: ReadonlyMap<string, TreeBlob>,
  fetchFn: typeof fetch,
  limit: number,
  signal?: AbortSignal,
): Promise<{ text: string; resolvedPath: string }> {
  const text = await fetchText(`${rawBase}/${encodePath(blob.path)}`, limit, fetchFn, signal);
  if (blob.mode !== '120000') return { text, resolvedPath: blob.path };
  const resolved = resolveSymlinkTarget(blob.path, text, allBlobs);
  if (!resolved || resolved.mode === '120000') return { text, resolvedPath: blob.path };
  return {
    text: await fetchText(`${rawBase}/${encodePath(resolved.path)}`, limit, fetchFn, signal),
    resolvedPath: resolved.path,
  };
}

function extractConfSources(text: string, vars: Map<string, string>): string[] {
  const expand = (v: string) => v.replace(/\$\{?([\w-]+)\}?/g, (whole, key: string) => vars.get('$' + key) ?? whole);
  const refs: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(?:^|\s)#.*$/, '').trim();
    if (!line) continue;
    const m = /^([\w$.:-]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const [, name, value] = m;
    if (!name || value === undefined) continue;
    if (name.startsWith('$')) vars.set(name, expand(value));
    else if (name === 'source') refs.push(expand(value).trim().replace(/^['"]|['"]$/g, ''));
  }
  return refs;
}

function extractLuaRequires(text: string): string[] {
  const stripped = text.replace(/--\[\[[\s\S]*?\]\]/g, '').replace(/--[^\r\n]*/g, '');
  const refs: string[] = [];
  for (const match of stripped.matchAll(/\brequire\s*(?:\(\s*(?:"([^"]+)"|'([^']+)')\s*\)|(?:"([^"]+)"|'([^']+)'))/g)) {
    const name = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? '').trim();
    if (name) refs.push(name);
  }
  return refs;
}

function resolveHyprBlob(
  hyprDir: string,
  currentResolvedPath: string,
  rawRef: string,
  format: ConfigFormat,
  allBlobs: ReadonlyMap<string, TreeBlob>,
): TreeBlob | undefined {
  if (format === 'lua') {
    const stripped = rawRef.replace(/\.lua$/i, '');
    const slashed = stripped.replaceAll('.', '/');
    const rels = [stripped + '.lua', slashed + '.lua', slashed + '/init.lua'];
    for (const rel of rels) {
      const full = joinNormalized(hyprDir, rel);
      if (full && allBlobs.has(full)) return allBlobs.get(full);
    }
    return undefined;
  }
  const trimmed = rawRef.replace(/^(?:~|\$HOME)\/\.config\/hypr\//i, '').replace(/^.*\/hypr\//i, '');
  const candidates = [
    joinNormalized(dirOf(currentResolvedPath), trimmed),
    joinNormalized(hyprDir, trimmed),
  ];
  for (const full of candidates) {
    if (full && allBlobs.has(full)) return allBlobs.get(full);
  }
  return undefined;
}

function resolveWaybarBlob(
  waybarDir: string,
  currentBlobPath: string,
  currentResolvedPath: string,
  rawRef: string,
  allBlobs: ReadonlyMap<string, TreeBlob>,
  scoped: readonly TreeBlob[],
): TreeBlob | undefined {
  if (/^[a-z][a-z0-9+.-]*:/i.test(rawRef) || rawRef.startsWith('//')) return undefined;
  const afterWaybar = rawRef.replace(/^(?:~|\$HOME)\/\.config\/waybar\//i, '').replace(/^.*\/waybar\//i, '');
  const candidates: Array<string | undefined> = [];
  if (afterWaybar !== rawRef) {
    candidates.push(joinNormalized(waybarDir, afterWaybar));
  } else if (!rawRef.startsWith('/') && !rawRef.startsWith('~')) {
    candidates.push(
      joinNormalized(dirOf(currentResolvedPath), rawRef),
      joinNormalized(dirOf(currentBlobPath), rawRef),
      joinNormalized(waybarDir, rawRef),
    );
  } else {
    const afterConfig = rawRef.replace(/^(?:~|\$HOME)\/\.config\//i, '');
    if (afterConfig !== rawRef) candidates.push(joinNormalized(dirOf(waybarDir), afterConfig));
  }
  for (const full of candidates) {
    if (full && allBlobs.has(full)) return allBlobs.get(full);
  }
  const base = rawRef.split('/').at(-1);
  if (base) {
    const inWaybar = scoped.filter(blob => relTo(waybarDir, blob.path) !== undefined && baseOf(blob.path) === base && !isIgnoredPath(blob.path));
    if (inWaybar.length === 1) return inWaybar[0];
  }
  return undefined;
}

function encodePath(path: string) {
  return path.split('/').map(encodeURIComponent).join('/');
}

async function mapLimited<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
  return results;
}

function buildResult(
  name: string,
  shareHash: string,
  source: ConfigSource | undefined,
  waybar: WaybarSource | undefined,
  greeter: GreeterSource | undefined,
  warnings: string[],
): RemoteImportResult {
  let appearance = { ...sample };
  if (source) {
    const inspected = inspectSource(source);
    if (inspected.found.length) appearance = inspected.appearance;
    if (inspected.error) warnings.push(inspected.error);
  }
  let validWaybar: WaybarSource | undefined;
  if (waybar) {
    try {
      compileWaybar(waybar, waybarDefaults.files['style.css']);
      validWaybar = waybar;
    } catch (error) {
      warnings.push('Waybar skipped: ' + (error instanceof Error ? error.message : 'Invalid Waybar config.'));
    }
  }
  if (!source && !validWaybar && !greeter) {
    throw new Error(warnings[0] || 'No Hyprland, Waybar, or Tuigreet config files were found at this link.');
  }
  return { name, appearance, source, waybar: validWaybar, greeter, shareHash, warnings };
}

async function importGitHubRepo(
  ref: Extract<RemoteRef, { kind: 'gh' }>,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<RemoteImportResult> {
  const treeRef = ref.ref ?? 'HEAD';
  const treeUrl = `https://api.github.com/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/git/trees/${encodeURIComponent(treeRef)}?recursive=1`;
  const treeJson = record(JSON.parse(await fetchText(treeUrl, 8 * 1024 * 1024, fetchFn, signal)));
  const rawTree = Array.isArray(treeJson?.tree) ? treeJson.tree : undefined;
  if (!rawTree) throw new Error('Could not read the GitHub repository tree.');

  const allBlobs = new Map<string, TreeBlob>();
  for (const item of rawTree) {
    const entry = record(item);
    if (entry?.type !== 'blob' || typeof entry.path !== 'string') continue;
    allBlobs.set(entry.path, {
      path: entry.path,
      mode: typeof entry.mode === 'string' ? entry.mode : '100644',
      size: typeof entry.size === 'number' ? entry.size : 0,
    });
  }

  let pinnedFile: TreeBlob | undefined;
  let scopePrefix = '';
  if (ref.path) {
    if (allBlobs.has(ref.path)) {
      pinnedFile = allBlobs.get(ref.path);
      scopePrefix = dirOf(ref.path);
    } else {
      scopePrefix = ref.path;
    }
  }

  const scoped = [...allBlobs.values()].filter(blob => !scopePrefix || blob.path.startsWith(scopePrefix + '/'));
  if (!scoped.length) throw new Error(`No files found under "${ref.path}" in ${ref.owner}/${ref.repo}.`);

  const rawBase = `https://raw.githubusercontent.com/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/${encodeURIComponent(treeRef)}`;
  const warnings: string[] = [];

  // 1. Discover Hyprland entry + modules + companions
  let hyprEntry: TreeBlob | undefined;
  if (pinnedFile && /\.(?:lua|conf)$/i.test(pinnedFile.path)) {
    hyprEntry = pinnedFile;
  } else {
    const candidates = scoped.filter(blob => /^hyprland\.(?:lua|conf)$/i.test(baseOf(blob.path)));
    candidates.sort((a, b) => scoreHyprEntry(b.path) - scoreHyprEntry(a.path));
    hyprEntry = candidates[0];
  }

  let source: ConfigSource | undefined;
  const hyprDir = hyprEntry ? dirOf(hyprEntry.path) : '';
  if (hyprEntry) {
    const format: ConfigFormat = /\.lua$/i.test(hyprEntry.path) ? 'lua' : 'conf';
    const ext = format === 'lua' ? /\.lua$/i : /\.conf$/i;
    const entryRel = relTo(hyprDir, hyprEntry.path) ?? baseOf(hyprEntry.path);
    const entryLoaded = await readBlobFollowingSymlink(hyprEntry, rawBase, allBlobs, fetchFn, maxConfigBytes, signal);
    const modules: Array<{ name: string; text: string }> = [];
    const companions: Array<{ name: string; text: string }> = [];
    const seenPaths = new Set<string>([hyprEntry.path]);
    const seenModuleNames = new Set<string>([entryRel]);
    const seenCompanionNames = new Set<string>([entryRel]);
    let budget = utf8Length(entryRel) + utf8Length(entryLoaded.text);

    // Phase 1: Dependency-driven BFS following `source = ...` (.conf) or `require(...)` (.lua).
    const confVars = new Map<string, string>();
    const queue: Array<{ blob: TreeBlob; text: string; resolvedPath: string }> = [
      { blob: hyprEntry, text: entryLoaded.text, resolvedPath: entryLoaded.resolvedPath },
    ];
    while (queue.length && modules.length < 120) {
      const current = queue.shift()!;
      const refs = format === 'lua' ? extractLuaRequires(current.text) : extractConfSources(current.text, confVars);
      const batch: TreeBlob[] = [];
      for (const refPath of refs) {
        const target = resolveHyprBlob(hyprDir, current.resolvedPath, refPath, format, allBlobs);
        if (!target || seenPaths.has(target.path) || target.size > 128 * 1024) continue;
        const rel = relTo(hyprDir, target.path);
        if (!rel || !isConfigFilename(rel, format) || seenModuleNames.has(rel)) continue;
        seenPaths.add(target.path);
        batch.push(target);
      }
      if (!batch.length) continue;
      const loaded = await mapLimited(batch, 6, blob =>
        readBlobFollowingSymlink(blob, rawBase, allBlobs, fetchFn, maxConfigBytes, signal));
      for (let i = 0; i < batch.length; i++) {
        const blob = batch[i]!;
        const rel = relTo(hyprDir, blob.path)!;
        const item = loaded[i]!;
        const cost = utf8Length(rel) + utf8Length(item.text);
        if (budget + cost > maxConfigBytes) {
          warnings.push(`Skipped ${rel} (192 KiB config budget).`);
          continue;
        }
        budget += cost;
        seenModuleNames.add(rel);
        modules.push({ name: rel, text: item.text });
        queue.push({ blob, text: item.text, resolvedPath: item.resolvedPath });
      }
    }

    // Phase 2: For Lua (which can do dynamic require like ML4W's load_variant), include remaining valid modules if they fit.
    const siblings = scoped
      .filter(blob => !seenPaths.has(blob.path) && relTo(hyprDir, blob.path) !== undefined && !isIgnoredPath(blob.path))
      .filter(blob => blob.size <= 128 * 1024);

    const extraBlobs: TreeBlob[] = [];
    if (format === 'lua') {
      const remainingLua = siblings
        .filter(blob => {
          const rel = relTo(hyprDir, blob.path)!;
          return ext.test(baseOf(rel)) && isConfigFilename(rel, 'lua') && !seenModuleNames.has(rel);
        })
        .sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path));
      extraBlobs.push(...remainingLua.slice(0, Math.max(0, 120 - modules.length)));
    }

    const companionBlobs = siblings
      .filter(blob => {
        const base = baseOf(blob.path);
        return companionPattern.test(base) && isConfigFilename(base, 'conf') && !seenCompanionNames.has(base);
      })
      .sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path))
      .slice(0, 6);

    const extraFetch = [...extraBlobs, ...companionBlobs];
    if (extraFetch.length) {
      const texts = await mapLimited(extraFetch, 6, blob =>
        readBlobFollowingSymlink(blob, rawBase, allBlobs, fetchFn, maxConfigBytes, signal));
      for (let i = 0; i < extraFetch.length; i++) {
        const blob = extraFetch[i]!;
        const rel = relTo(hyprDir, blob.path)!;
        const base = baseOf(rel);
        const text = texts[i]!.text;
        const isComp = i >= extraBlobs.length;
        const name = isComp ? base : rel;
        if (isComp ? seenCompanionNames.has(name) : seenModuleNames.has(name)) continue;
        const cost = utf8Length(name) + utf8Length(text);
        if (budget + cost > maxConfigBytes) {
          warnings.push(`Skipped ${name} (192 KiB config budget).`);
          continue;
        }
        budget += cost;
        if (isComp) {
          seenCompanionNames.add(name);
          companions.push({ name, text });
        } else {
          seenModuleNames.add(name);
          modules.push({ name, text });
        }
      }
    }

    const candidate: ConfigSource = {
      format,
      name: entryRel,
      text: entryLoaded.text,
      ...(modules.length ? { modules } : {}),
      ...(companions.length ? { companions } : {}),
    };
    const validated = readPreviewSource(candidate);
    if (validated && configBytes(validated) <= maxConfigBytes) source = validated;
    else warnings.push('Hyprland config could not be validated within preview limits.');
  }

  // 2. Discover Waybar (dependency-driven BFS over JSONC `include` and CSS `@import`)
  let waybar: WaybarSource | undefined;
  let waybarDir: string | undefined;
  let waybarEntryBlob: TreeBlob | undefined;

  if (pinnedFile && (waybarFileKind(baseOf(pinnedFile.path)) === 'config' || waybarFileKind(baseOf(pinnedFile.path)) === 'style')) {
    waybarDir = dirOf(pinnedFile.path);
    if (waybarFileKind(baseOf(pinnedFile.path)) === 'config') waybarEntryBlob = pinnedFile;
  } else {
    const dirSet = new Set<string>();
    for (const blob of scoped) {
      if (isIgnoredPath(blob.path)) continue;
      const dir = dirOf(blob.path);
      const base = baseOf(blob.path);
      if (/(?:^|\/)waybar$/i.test(dir)) dirSet.add(dir);
      else if (scopePrefix && dir === scopePrefix && (waybarFileKind(base) === 'config' || waybarFileKind(base) === 'style')) {
        dirSet.add(dir);
      }
    }
    const dirs = [...dirSet].sort((a, b) => scoreWaybarDir(b, hyprDir) - scoreWaybarDir(a, hyprDir));
    waybarDir = dirs[0];
  }

  if (waybarDir !== undefined) {
    const inDir = scoped
      .filter(blob => relTo(waybarDir!, blob.path) !== undefined && !isIgnoredPath(blob.path) && blob.size <= 128 * 1024);

    if (!waybarEntryBlob) {
      const topConfigs = inDir.filter(blob => !relTo(waybarDir!, blob.path)!.includes('/') && /^config(?:\.jsonc?)?$/i.test(baseOf(blob.path)));
      const defaultTheme = inDir.filter(blob => /(?:^|\/)themes\/default\/config(?:\.jsonc?)?$/i.test(relTo(waybarDir!, blob.path)!));
      const layoutConfigs = inDir.filter(blob => /(?:^|\/)(?:layouts?|themes)\/.*(?:config(?:\.jsonc?)?|\.jsonc?)$/i.test(relTo(waybarDir!, blob.path)!));
      const anyConfigs = inDir.filter(blob => /^config(?:\.jsonc?)?$|\.jsonc?$/i.test(baseOf(blob.path)));
      waybarEntryBlob = topConfigs[0] ?? defaultTheme[0] ?? layoutConfigs[0] ?? anyConfigs[0];
    }

    if (waybarEntryBlob) {
      const entryRel = relTo(waybarDir, waybarEntryBlob.path)!;
      const entrySubdir = dirOf(entryRel);
      const topStyle = (entrySubdir
        ? inDir.find(blob => relTo(waybarDir!, blob.path)!.toLowerCase() === `${entrySubdir.toLowerCase()}/style.css`)
          ?? inDir.find(blob => dirOf(relTo(waybarDir!, blob.path)!) === entrySubdir && /\.css$/i.test(baseOf(blob.path)))
        : undefined)
        ?? inDir.find(blob => relTo(waybarDir!, blob.path)!.toLowerCase() === 'style.css')
        ?? inDir.find(blob => !relTo(waybarDir!, blob.path)!.includes('/') && /\.css$/i.test(baseOf(blob.path)))
        ?? inDir.find(blob => /\.css$/i.test(baseOf(blob.path)));

      const styleRel = topStyle ? relTo(waybarDir, topStyle.path) : undefined;
      const initialBlobs: Array<{ blob: TreeBlob; key: string; kind: 'config' | 'style' }> = [
        { blob: waybarEntryBlob, key: entryRel, kind: 'config' },
        ...(topStyle && styleRel && waybarFileKind(styleRel) === 'style' ? [{ blob: topStyle, key: styleRel, kind: 'style' as const }] : []),
      ];

      const files: Record<string, string> = {};
      let bytes = 0;
      const visitedBlobs = new Set<string>(initialBlobs.map(item => item.blob.path));
      const initialLoaded = await mapLimited(initialBlobs, 6, item =>
        readBlobFollowingSymlink(item.blob, rawBase, allBlobs, fetchFn, maxWaybarBytes, signal));

      const wbQueue: Array<{ blobPath: string; resolvedPath: string; kind: 'config' | 'style'; text: string }> = [];
      for (let i = 0; i < initialBlobs.length; i++) {
        const item = initialBlobs[i]!;
        const loaded = initialLoaded[i]!;
        const len = utf8Length(loaded.text);
        if (bytes + len > maxWaybarBytes) {
          warnings.push(`Skipped Waybar file ${item.key} (192 KiB budget).`);
          continue;
        }
        bytes += len;
        files[item.key] = loaded.text;
        wbQueue.push({ blobPath: item.blob.path, resolvedPath: loaded.resolvedPath, kind: item.kind, text: loaded.text });
      }

      while (wbQueue.length && Object.keys(files).length < maxWaybarFiles) {
        const current = wbQueue.shift()!;
        const refs = waybarReferences(current.kind, current.text);
        const batch: Array<{ blob: TreeBlob; key: string; kind: 'config' | 'style' }> = [];
        for (const refPath of refs) {
          const target = resolveWaybarBlob(waybarDir, current.blobPath, current.resolvedPath, refPath, allBlobs, scoped);
          if (!target || visitedBlobs.has(target.path) || target.size > 128 * 1024) continue;
          const insideRel = relTo(waybarDir, target.path);
          const candidateKey = insideRel && waybarFileKind(insideRel) === current.kind
            ? insideRel
            : waybarFileKind(baseOf(target.path)) === current.kind ? baseOf(target.path) : undefined;
          if (!candidateKey || Object.hasOwn(files, candidateKey)) continue;
          visitedBlobs.add(target.path);
          batch.push({ blob: target, key: candidateKey, kind: current.kind });
        }
        if (!batch.length) continue;
        const loaded = await mapLimited(batch, 6, item =>
          readBlobFollowingSymlink(item.blob, rawBase, allBlobs, fetchFn, maxWaybarBytes, signal));
        for (let i = 0; i < batch.length; i++) {
          const item = batch[i]!;
          const res = loaded[i]!;
          if (Object.keys(files).length >= maxWaybarFiles) break;
          const len = utf8Length(res.text);
          if (bytes + len > maxWaybarBytes) {
            warnings.push(`Skipped Waybar file ${item.key} (192 KiB budget).`);
            continue;
          }
          bytes += len;
          files[item.key] = res.text;
          wbQueue.push({ blobPath: item.blob.path, resolvedPath: res.resolvedPath, kind: item.kind, text: res.text });
        }
      }

      waybar = readWaybarSource({ entry: entryRel, ...(styleRel && Object.hasOwn(files, styleRel) ? { style: styleRel } : {}), files });
    }
  }

  // 3. Discover optional Tuigreet TOML
  let greeter: GreeterSource | undefined;
  const greeterBlob = scoped.find(blob => !isIgnoredPath(blob.path)
    && (/(?:^|\/)(?:greetd|tuigreet)\/.*\.toml$/i.test(blob.path) || /^tuigreet\.toml$/i.test(baseOf(blob.path))));
  if (greeterBlob) {
    const toml = (await readBlobFollowingSymlink(greeterBlob, rawBase, allBlobs, fetchFn, 32 * 1024, signal)).text;
    greeter = readGreeterSource({ toml, command: '' });
  }

  const label = `${ref.owner}/${ref.repo}` + (ref.path ? `/${ref.path}` : '');
  return buildResult(label, formatRemoteHash(ref), source, waybar, greeter, warnings);
}

async function importGitHubGist(
  ref: Extract<RemoteRef, { kind: 'gist' }>,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<RemoteImportResult> {
  const apiUrl = `https://api.github.com/gists/${encodeURIComponent(ref.id)}`;
  const data = record(JSON.parse(await fetchText(apiUrl, 2 * 1024 * 1024, fetchFn, signal)));
  const rawFiles = record(data?.files);
  if (!rawFiles) throw new Error('Could not read the GitHub Gist.');

  const entries = Object.entries(rawFiles);
  const loaded = new Map<string, string>();
  await mapLimited(entries.slice(0, 64), 6, async ([filename, value]) => {
    const file = record(value);
    if (!file) return;
    if (file.truncated === true && typeof file.raw_url === 'string') {
      loaded.set(filename, await fetchText(file.raw_url, maxPreviewBytes, fetchFn, signal));
    } else if (typeof file.content === 'string') {
      loaded.set(filename, file.content);
    }
  });

  // Check for an exported Hyprland Inspector JSON snapshot inside the Gist.
  for (const [filename, content] of loaded) {
    if (!/\.json$/i.test(filename)) continue;
    try {
      const snap = readSnapshot(content);
      return {
        name: (typeof data?.description === 'string' && data.description.trim()) || `Gist ${ref.id.slice(0, 8)}`,
        appearance: snap.appearance,
        source: snap.source,
        waybar: snap.waybar,
        statusBar: snap.statusBar,
        greeter: snap.greeter,
        greeterAtBoot: snap.greeterAtBoot,
        wallpaper: snap.wallpaper,
        output: snap.output,
        workspaceRules: snap.workspaceRules,
        isSnapshot: true,
        shareHash: formatRemoteHash(ref),
        warnings: [],
      };
    } catch { /* Not a preview snapshot JSON; continue classifying files. */ }
  }

  const warnings: string[] = [];
  const luaFiles = [...loaded.entries()].filter(([name]) => /\.lua$/i.test(name));
  const confFiles = [...loaded.entries()].filter(([name]) => /\.conf$/i.test(name));
  const companionFiles = confFiles.filter(([name]) => companionPattern.test(name));
  const hyprConfFiles = confFiles.filter(([name]) => !companionPattern.test(name) && !ignoredHyprConf.test(name));

  let source: ConfigSource | undefined;
  if (luaFiles.length) {
    const entry = luaFiles.find(([name]) => name.toLowerCase() === 'hyprland.lua') ?? luaFiles[0]!;
    const modules = luaFiles.filter(([name]) => name !== entry[0]).map(([name, text]) => ({ name, text }));
    const companions = companionFiles.map(([name, text]) => ({ name, text }));
    source = readPreviewSource({ format: 'lua', name: entry[0], text: entry[1], ...(modules.length ? { modules } : {}), ...(companions.length ? { companions } : {}) });
  } else if (hyprConfFiles.length) {
    const entry = hyprConfFiles.find(([name]) => name.toLowerCase() === 'hyprland.conf') ?? hyprConfFiles[0]!;
    const modules = hyprConfFiles.filter(([name]) => name !== entry[0]).map(([name, text]) => ({ name, text }));
    const companions = companionFiles.map(([name, text]) => ({ name, text }));
    source = readPreviewSource({ format: 'conf', name: entry[0], text: entry[1], ...(modules.length ? { modules } : {}), ...(companions.length ? { companions } : {}) });
  } else if (companionFiles.length) {
    const companions = companionFiles.map(([name, text]) => ({ name, text }));
    source = readPreviewSource({ format: 'lua', name: 'hyprland.lua', text: '', companions });
  }

  const wbFiles: Record<string, string> = {};
  for (const [name, content] of loaded) {
    const kind = waybarFileKind(name);
    if (kind === 'style') wbFiles[name] = content;
    else if (kind === 'config' && (/^config$|\.jsonc?$/i.test(name) || /^\s*(?:\/[/*]|[{[])/.test(content))) {
      wbFiles[name] = content;
    }
  }
  const wbNames = Object.keys(wbFiles);
  const wbConfigs = wbNames.filter(name => waybarFileKind(name) === 'config');
  const wbStyles = wbNames.filter(name => waybarFileKind(name) === 'style');
  const importedStyles = new Set(wbStyles.flatMap(name =>
    waybarReferences('style', wbFiles[name]!).map(ref => ref.split('/').at(-1)?.toLowerCase() ?? '')));
  const wbEntry = wbConfigs.find(name => /^config(?:\.jsonc?)?$/i.test(name))
    ?? wbConfigs.find(name => /waybar|config/i.test(name))
    ?? wbConfigs[0];
  const wbStyle = wbStyles.find(name => name.toLowerCase() === 'style.css')
    ?? wbStyles.find(name => /(?:waybar|style)/i.test(name))
    ?? wbStyles.find(name => !importedStyles.has(name.toLowerCase()))
    ?? wbStyles[0];
  const waybar = wbEntry ? readWaybarSource({ entry: wbEntry, ...(wbStyle ? { style: wbStyle } : {}), files: wbFiles }) : undefined;

  const tomlFiles = [...loaded.entries()].filter(([name]) => /\.toml$/i.test(name));
  const tomlEntry = tomlFiles.find(([name]) => /tuigreet|greetd/i.test(name))
    ?? tomlFiles.find(([, content]) => /^\s*\[(?:theme|display|remember|user_menu|session|layout)\]\s*$/m.test(content))
    ?? tomlFiles[0];
  const greeter = tomlEntry ? readGreeterSource({ toml: tomlEntry[1], command: '' }) : undefined;

  const label = (typeof data?.description === 'string' && data.description.trim().slice(0, 48)) || `Gist ${ref.id.slice(0, 8)}`;
  return buildResult(label, formatRemoteHash(ref), source, waybar, greeter, warnings);
}

async function importRemoteUrl(
  ref: Extract<RemoteRef, { kind: 'url' }>,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<RemoteImportResult> {
  const text = await fetchText(ref.url, maxPreviewBytes, fetchFn, signal);
  const url = new URL(ref.url);
  const filename = decodeURIComponent(url.pathname.split('/').at(-1) || 'preview.json');

  try {
    const snap = readSnapshot(text);
    return {
      name: filename,
      appearance: snap.appearance,
      source: snap.source,
      waybar: snap.waybar,
      statusBar: snap.statusBar,
      greeter: snap.greeter,
      greeterAtBoot: snap.greeterAtBoot,
      wallpaper: snap.wallpaper,
      output: snap.output,
      workspaceRules: snap.workspaceRules,
      isSnapshot: true,
      shareHash: formatRemoteHash(ref),
      warnings: [],
    };
  } catch { /* Not a snapshot JSON; try single-file config formats. */ }

  if (/\.lua$/i.test(filename)) {
    const source = readPreviewSource({ format: 'lua', name: filename, text });
    return buildResult(filename, formatRemoteHash(ref), source, undefined, undefined, []);
  }
  if (/\.conf$/i.test(filename)) {
    const source = readPreviewSource({ format: 'conf', name: filename, text });
    return buildResult(filename, formatRemoteHash(ref), source, undefined, undefined, []);
  }
  if (waybarFileKind(filename) === 'config' && (/^config$|\.jsonc?$/i.test(filename) || /^\s*(?:\/[/*]|[{[])/.test(text))) {
    const waybar = readWaybarSource({ entry: filename, files: { [filename]: text } });
    return buildResult(filename, formatRemoteHash(ref), undefined, waybar, undefined, []);
  }
  throw new Error('The URL did not return a Hyprland preview snapshot, Lua/Hyprlang config, or Waybar config.');
}

export async function importRemote(
  ref: RemoteRef,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<RemoteImportResult> {
  const result = ref.kind === 'gh' ? await importGitHubRepo(ref, fetchFn, signal)
    : ref.kind === 'gist' ? await importGitHubGist(ref, fetchFn, signal)
    : await importRemoteUrl(ref, fetchFn, signal);
  return {
    ...result,
    ...(ref.output ? { output: ref.output } : {}),
    ...(ref.greeterAtBoot !== undefined ? { greeterAtBoot: ref.greeterAtBoot } : {}),
    ...(ref.statusBar ? { statusBar: ref.statusBar } : {}),
  };
}

export function isDefaultAppearance(appearance: Appearance) {
  return (Object.keys(defaults) as Array<keyof Appearance>).every(key => appearance[key] === defaults[key]);
}
