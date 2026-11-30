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
  const { id, keys, flags, dispatcher, args, skipReason, callbackId } = data;
  return { id, keys, flags, dispatcher, args, location: readPreviewLocation(data.location ?? data), defaultBinding: data.defaultBinding === 1,
    skipReason: typeof skipReason === 'string' ? skipReason : undefined,
    callbackId: typeof callbackId === 'number' && Number.isSafeInteger(callbackId) && callbackId > 0 ? callbackId : undefined };
}

export function readPreviewMonitor(value: unknown): PreviewMonitor | undefined {
  const data = record(value);
  if (typeof data?.name !== 'string' || typeof data.mode !== 'string' || typeof data.scale !== 'number') return;
  return { name: data.name, mode: data.mode, scale: data.scale };
}

function readNotice(value: unknown): PreviewNotice | undefined {
  const data = record(value);
  if (!data || (data.type !== 'skipped' && data.type !== 'unsupported' && data.type !== 'error')
    || typeof data.detail !== 'string') return;
  return { type: data.type, detail: data.detail, location: readPreviewLocation(data.location) };
}

function readList<T>(value: unknown, read: (item: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(value)) return;
  return value.flatMap(item => {
    const itemData = read(item);
    return itemData === undefined ? [] : [itemData];
  });
}

export function readPreviewMessage(value: unknown): PreviewMessage | undefined {
  const data = record(value);
  if (data?.type === 'preview-lock' || data?.type === 'preview-terminal') return { type: data.type };
  if (data?.type === 'bind-hit' && typeof data.keys === 'string') return { type: data.type, keys: data.keys };
  if (data?.type === 'bind-fired') {
    const event = record(data.event);
    if (typeof event?.keys === 'string' && Array.isArray(event.flags) && event.flags.every(flag => typeof flag === 'string')
      && typeof event.dispatcher === 'string'
      && typeof event.args === 'string' && typeof event.outcome === 'string') {
      const { keys, flags, dispatcher, args, outcome } = event;
      return { type: data.type, event: { keys, flags, dispatcher, args, outcome } };
    }
  }
  if (data?.type === 'source-report') {
    const report = record(data.report);
    if (typeof report?.loaded !== 'number' || typeof report.skipped !== 'number' || typeof report.unsupported !== 'number') return;
    const notices = readList(report.notices, readNotice);
    const monitors = readList(report.monitors, readPreviewMonitor);
    const binds = readList(report.binds, readPreviewBind);
    if (notices && monitors && binds) {
      return { type: data.type, hasSource: data.hasSource !== false,
        report: { loaded: report.loaded, skipped: report.skipped, unsupported: report.unsupported, notices, monitors, binds } };
    }
  }
}
