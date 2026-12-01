import { record } from './appearance';

export const workspaceLayouts = {
  dwindle: 'Dwindle',
  master: 'Master',
  scrolling: 'Scrolling',
  monocle: 'Monocle',
} as const;
export type WorkspaceLayout = keyof typeof workspaceLayouts;

export const masterOrientations = ['left', 'right', 'top', 'bottom', 'center'] as const;
export type MasterOrientation = (typeof masterOrientations)[number];

export const scrollingDirections = ['right', 'left', 'down', 'up'] as const;
export type ScrollingDirection = (typeof scrollingDirections)[number];

export interface WorkspaceLayoutOpts {
  orientation?: MasterOrientation;
  direction?: ScrollingDirection;
}

export interface Workspace {
  selector: string;
  name: string;
  layout: string;
  active: boolean;
}

export interface WorkspaceRule {
  selector: string;
  layout: WorkspaceLayout;
  layoutOpts?: WorkspaceLayoutOpts;
}

export function isWorkspaceSelector(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && !/[\x00-\x1f\x7f]/.test(value)
    && /^(?:[1-9]\d{0,9}|(?:name|special):.+)$/u.test(value);
}

export function isWorkspaceLayout(value: unknown): value is WorkspaceLayout {
  return typeof value === 'string' && Object.hasOwn(workspaceLayouts, value);
}

export function isMasterOrientation(value: unknown): value is MasterOrientation {
  return typeof value === 'string' && (masterOrientations as readonly string[]).includes(value);
}

export function isScrollingDirection(value: unknown): value is ScrollingDirection {
  return typeof value === 'string' && (scrollingDirections as readonly string[]).includes(value);
}

function readLayoutOpts(layout: WorkspaceLayout, value: unknown): WorkspaceLayoutOpts | undefined | null {
  if (value === undefined) return undefined;
  const raw = record(value);
  if (!raw) return null;
  const opts: WorkspaceLayoutOpts = {};
  for (const [key, item] of Object.entries(raw)) {
    if (item === undefined) continue;
    if (key === 'orientation') {
      if (!isMasterOrientation(item)) return null;
      if (layout === 'master') opts.orientation = item;
    } else if (key === 'direction') {
      if (!isScrollingDirection(item)) return null;
      if (layout === 'scrolling') opts.direction = item;
    } else {
      return null;
    }
  }
  return Object.keys(opts).length ? opts : undefined;
}

export function readWorkspaces(value: unknown): Workspace[] | undefined {
  if (!Array.isArray(value)) return;
  return value.flatMap(item => {
    const ws = record(item);
    if (!isWorkspaceSelector(ws?.selector) || typeof ws.name !== 'string'
      || typeof ws.layout !== 'string' || typeof ws.active !== 'boolean') return [];
    return [{ selector: ws.selector, name: ws.name, layout: ws.layout, active: ws.active }];
  });
}

export function readWorkspaceRules(value: unknown): WorkspaceRule[] | undefined {
  if (!Array.isArray(value) || value.length > 128) return;
  const rules = new Map<string, WorkspaceRule>();
  for (const item of value) {
    const rule = record(item);
    if (!isWorkspaceSelector(rule?.selector) || !isWorkspaceLayout(rule.layout) || rules.has(rule.selector)) return;
    const layoutOpts = readLayoutOpts(rule.layout, rule.layoutOpts);
    if (layoutOpts === null) return;
    rules.set(rule.selector, layoutOpts ? { selector: rule.selector, layout: rule.layout, layoutOpts } : { selector: rule.selector, layout: rule.layout });
  }
  return [...rules.values()];
}

export function workspaceRulesLua(rules: readonly WorkspaceRule[]) {
  return rules.map(rule => {
    const fields = [
      `workspace = ${JSON.stringify(rule.selector)}`,
      `layout = "${rule.layout}"`,
    ];
    const opts: string[] = [];
    if (rule.layout === 'master' && rule.layoutOpts?.orientation) {
      opts.push(`orientation = ${JSON.stringify(rule.layoutOpts.orientation)}`);
    }
    if (rule.layout === 'scrolling' && rule.layoutOpts?.direction) {
      opts.push(`direction = ${JSON.stringify(rule.layoutOpts.direction)}`);
    }
    if (opts.length) fields.push(`layout_opts = { ${opts.join(', ')} }`);
    return `hl.workspace_rule({ ${fields.join(', ')} })`;
  }).join('\n');
}
