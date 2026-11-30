import { expect, test } from 'bun:test';
import { sample } from '../src/appearance';
import { fromHash, makeLink, readSnapshot } from '../src/share';
import { workspaceRulesLua, type WorkspaceRule } from '../src/workspaces';

test('a shared preview restores independent native layout rules', async () => {
  const workspaceRules: WorkspaceRule[] = [
    { selector: '1', layout: 'master' },
    { selector: 'name:Design "wide"', layout: 'scrolling' },
  ];
  const url = new URL(await makeLink('https://inspector.example/', { version: 1, appearance: sample, workspaceRules }));
  const snapshot = await fromHash(url.hash);
  expect(snapshot?.workspaceRules).toEqual(workspaceRules);
  expect(workspaceRulesLua(snapshot?.workspaceRules ?? [])).toContain(
    String.raw`hl.workspace_rule({ workspace = "name:Design \"wide\"", layout = "scrolling" })`,
  );
});

test('preview imports reject workspace layouts outside the native choices', () => {
  const input = { version: 1, appearance: sample, workspaceRules: [{ selector: '1', layout: 'custom' }] };
  expect(() => readSnapshot(JSON.stringify(input))).toThrow('invalid workspace rules');
});
