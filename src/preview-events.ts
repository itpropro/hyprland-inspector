import { record } from './appearance';
import type { Workspace } from './workspaces';

export interface PreviewLocation {
  file: string;
  line: number;
}

export interface PreviewBind {
  id: number;
  keys: string;
  flags: string[];
  dispatcher: string;
  args: string;
  location?: PreviewLocation;
  skipReason?: string;
  callbackId?: number;
  defaultBinding?: boolean;
  submap?: string;
}

export interface PreviewBindEvent {
  keys: string;
  flags: string[];
  dispatcher: string;
  args: string;
  outcome: string;
}

export interface PreviewMonitor {
  name: string;
  mode: string;
  scale: number;
}

export interface PreviewNotice {
  type: 'skipped' | 'unsupported' | 'error';
  detail: string;
  location?: PreviewLocation;
}

export interface PreviewReport {
  loaded: number;
  skipped: number;
  unsupported: number;
  notices: PreviewNotice[];
  monitors: PreviewMonitor[];
  binds: PreviewBind[];
}

export type PreviewMessage =
  | { type: 'source-report'; report: PreviewReport; hasSource?: boolean }
  | { type: 'bind-fired'; event: PreviewBindEvent }
  | { type: 'bind-hit'; keys: string }
  | { type: 'workspaces'; workspaces: Workspace[] }
  | { type: 'submap'; name: string }
  | { type: 'preview-lock' }
  | { type: 'preview-terminal' };

export function readPreviewLocation(value: unknown): PreviewLocation | undefined {
  const data = record(value);
  if (typeof data?.file === 'string' && data.file.length && typeof data.line === 'number'
    && Number.isSafeInteger(data.line) && data.line > 0) return { file: data.file, line: data.line };
}

export function readPreviewBind(value: unknown): PreviewBind | undefined {
  const data = record(value);
  if (typeof data?.id !== 'number' || !Number.isSafeInteger(data.id) || typeof data.keys !== 'string'
    || !Array.isArray(data.flags) || !data.flags.every(flag => typeof flag === 'string')
    || typeof data.dispatcher !== 'string' || typeof data.args !== 'string') return;
  const { id, keys, flags, dispatcher, args, skipReason, callbackId, submap } = data;
  return { id, keys, flags, dispatcher, args, location: readPreviewLocation(data.location ?? data), defaultBinding: data.defaultBinding === 1,
    skipReason: typeof skipReason === 'string' ? skipReason : undefined,
    callbackId: typeof callbackId === 'number' && Number.isSafeInteger(callbackId) && callbackId > 0 ? callbackId : undefined,
    submap: typeof submap === 'string' && submap.length ? submap : undefined };
}

export function readPreviewMonitor(value: unknown): PreviewMonitor | undefined {
  const data = record(value);
  if (typeof data?.name !== 'string' || typeof data.mode !== 'string' || typeof data.scale !== 'number') return;
  return { name: data.name, mode: data.mode, scale: data.scale };
}
