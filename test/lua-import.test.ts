import { expect, test } from 'bun:test';
import { inspectSource, moduleAliases } from '../src/config';
import { readSnapshot } from '../src/share';

test('loads a split config in require order and reads settings from a returned table', () => {
  const source = {
    format: 'lua' as const,
    name: 'hyprland.lua',
    text: `
      require "conf.decoration"
      local theme = require("conf/theme")
      require("conf.decoration")
      hl.config({ general = { gaps_in = theme.gaps, col = { active_border = theme.border } } })
    `,
    modules: [
      { name: 'theme.lua', text: 'return { gaps = 14, border = "rgb(aabbcc)" }' },
      { name: 'decoration.lua', text: 'local radius = 19; hl.config({ decoration = { rounding = radius } })' },
      { name: 'unused.lua', text: 'hl.config({ decoration = { rounding = 1 } })' },
    ],
  };

  const result = inspectSource(source);
  expect(result.error).toBe('');
  expect(result.appearance.rounding).toBe(19);
  expect(result.appearance.innerGap).toBe(14);
  expect(result.appearance.activeBorder).toBe('#aabbcc');
  expect(readSnapshot(JSON.stringify({ version: 1, appearance: result.appearance, source })).source).toEqual(source);
});

test('merges independent snippets when no hyprland.lua is selected', () => {
  const source = {
    format: 'lua' as const,
    name: 'layout.lua',
    text: 'hl.config({ general = { gaps_in = 12, gaps_out = 25 } })',
    modules: [{ name: 'override.lua', text: 'hl.config({ ["general.gaps_in"] = 9 })' }],
  };

  const { appearance } = inspectSource(source);
  expect(appearance.innerGap).toBe(9);
  expect(appearance.outerGap).toBe(25);
});

test('reports the missing module and the file with a syntax error', () => {
  const source = {
    format: 'lua' as const,
    name: 'hyprland.lua',
    text: 'require("missing"); require("broken")',
    modules: [{ name: 'broken.lua', text: 'local opts = {' }],
  };

  const result = inspectSource(source);
  expect(result.error).toContain('broken.lua');
  expect(result.error).toContain('missing');
});

test('uses unique and explicit module aliases and keeps them with companion files in shared previews', () => {
  const source = {
    format: 'lua' as const,
    name: 'hyprland.lua',
    text: 'require("general"); require("decoration"); require("window-rules")("DP-1")',
    modules: [
      { name: 'general-desktop.LUA', text: 'hl.config({ general = { gaps_in = 6, gaps_out = { top = 0, right = 6, bottom = 6, left = 6 } } })' },
      { name: 'decoration-desktop.lua', text: 'hl.config({ decoration = { rounding = 10 } })' },
      { name: 'decoration-laptop.lua', text: 'hl.config({ decoration = { rounding = 22 } })' },
      { name: 'window-rules-desktop.lua', text: 'hl.config({ decoration = { blur = { size = 11 } } }); return function() end' },
    ],
    aliases: { decoration: 'decoration-desktop.lua' },
    companions: [{ name: 'hyprlock-desktop.conf', text: 'label { text = $TIME }' }],
  };

  const result = inspectSource(source);
  expect(result.error).toBe('');
  expect(result.appearance).toMatchObject({ innerGap: 6, outerGap: 0, rounding: 10, blurSize: 11 });
  expect(moduleAliases(source)).toEqual([
    { name: 'general', candidates: ['general-desktop.LUA'], selected: 'general-desktop.LUA' },
    { name: 'decoration', candidates: ['decoration-desktop.lua', 'decoration-laptop.lua'], selected: 'decoration-desktop.lua' },
    { name: 'window-rules', candidates: ['window-rules-desktop.lua'], selected: 'window-rules-desktop.lua' },
  ]);
  expect(readSnapshot(JSON.stringify({ version: 1, appearance: result.appearance, source })).source).toEqual(source);
});

test('rejects file paths and external alias targets in imported preview files', () => {
  const appearance = inspectSource({ format: 'lua', text: '' }).appearance;
  const source = { format: 'lua', text: '', name: 'hyprland.lua' };
  const read = (extra: object) => readSnapshot(JSON.stringify({ version: 1, appearance, source: { ...source, ...extra } }));

  expect(() => read({ name: '../hyprland.lua' })).toThrow('invalid config source');
  expect(() => read({ modules: [{ name: '../general.lua', text: '' }] })).toThrow('invalid config source');
  expect(() => read({ companions: [{ name: '../hyprlock.conf', text: '' }] })).toThrow('invalid config source');
  expect(() => read({ aliases: { general: 'general-desktop.lua' } })).toThrow('invalid config source');
});

test('resolves nested Lua init modules, refresh-rate filenames, and recursive Hyprlang sources', () => {
  const luaResult = inspectSource({
    format: 'lua',
    name: 'hyprland.lua',
    text: 'local lib = require("hyprland.lib"); require("conf.monitors.2560x1440@120"); hl.config({ decoration = { rounding = lib.round } })',
    modules: [
      { name: 'hyprland/lib/init.lua', text: 'return { round = 21 }' },
      { name: 'conf/monitors/2560x1440@120.lua', text: 'hl.config({ general = { border_size = 4 } })' },
    ],
  });
  expect(luaResult.error).toBe('');
  expect(luaResult.appearance).toMatchObject({ rounding: 21, borderSize: 4 });

  const confResult = inspectSource({
    format: 'conf',
    name: 'hyprland.conf',
    text: '$dir = $HOME/.config/hypr/sub # folder\nsource = $dir/theme.conf # colors\n',
    modules: [
      { name: 'sub/theme.conf', text: 'general {\n  gaps_in = 3, 6\n  col.active_border = rgb(10, 20, 30)\n}\n' },
    ],
  });
  expect(confResult.appearance).toMatchObject({ innerGap: 3, activeBorder: '#0a141e' });
});
