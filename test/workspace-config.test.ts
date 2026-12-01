import { expect, test } from 'bun:test';
import { sample } from '../src/appearance';
import { fromHash, makeLink, readSnapshot } from '../src/share';
import { workspaceRulesLua, type WorkspaceRule } from '../src/workspaces';

test('a shared preview restores independent native layout rules and layout_opts', async () => {
  const workspaceRules: WorkspaceRule[] = [
    { selector: '1', layout: 'master', layoutOpts: { orientation: 'top' } },
    { selector: 'name:Design "wide"', layout: 'scrolling', layoutOpts: { direction: 'down' } },
    { selector: '3', layout: 'dwindle' },
  ];
  const url = new URL(await makeLink('https://inspector.example/', { version: 1, appearance: sample, workspaceRules }));
  const snapshot = await fromHash(url.hash);
  expect(snapshot?.workspaceRules).toEqual(workspaceRules);
  const lua = workspaceRulesLua(snapshot?.workspaceRules ?? []);
  expect(lua).toContain('hl.workspace_rule({ workspace = "1", layout = "master", layout_opts = { orientation = "top" } })');
  expect(lua).toContain(
    String.raw`hl.workspace_rule({ workspace = "name:Design \"wide\"", layout = "scrolling", layout_opts = { direction = "down" } })`,
  );
  expect(lua).toContain('hl.workspace_rule({ workspace = "3", layout = "dwindle" })');
});

test('preview imports reject workspace layouts or layout_opts outside the native choices', () => {
  const badLayout = { version: 1, appearance: sample, workspaceRules: [{ selector: '1', layout: 'custom' }] };
  expect(() => readSnapshot(JSON.stringify(badLayout))).toThrow('invalid workspace rules');
  const badOpt = { version: 1, appearance: sample, workspaceRules: [{ selector: '1', layout: 'master', layoutOpts: { orientation: 'diagonal' } }] };
  expect(() => readSnapshot(JSON.stringify(badOpt))).toThrow('invalid workspace rules');
});
