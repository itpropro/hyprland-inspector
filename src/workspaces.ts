import { record } from './appearance';

export const workspaceLayouts = {
  dwindle: 'Dwindle',
  master: 'Master',
  scrolling: 'Scrolling',
  monocle: 'Monocle',
} as const;
export type WorkspaceLayout = keyof typeof workspaceLayouts;

export interface Workspace {
  selector: string;
  name: string;
  layout: string;
  active: boolean;
}

export interface WorkspaceRule {
  selector: string;
  layout: WorkspaceLayout;
}

export function isWorkspaceSelector(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && !/[\x00-\x1f\x7f]/.test(value)
    && /^(?:[1-9]\d{0,9}|(?:name|special):.+)$/u.test(value);
}

export function isWorkspaceLayout(value: unknown): value is WorkspaceLayout {
  return typeof value === 'string' && Object.hasOwn(workspaceLayouts, value);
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
    rules.set(rule.selector, { selector: rule.selector, layout: rule.layout });
  }
  return [...rules.values()];
}

export function workspaceRulesLua(rules: readonly WorkspaceRule[]) {
  return rules.map(rule => `hl.workspace_rule({ workspace = ${JSON.stringify(rule.selector)}, layout = "${rule.layout}" })`).join('\n');
}
