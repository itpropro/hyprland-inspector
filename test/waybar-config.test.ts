import { expect, test } from 'bun:test';
import { compileWaybar, readWaybarSource } from '../src/waybar-config';

test('adapts a split desktop config and keeps its shell actions out of the guest', () => {
  const { files, notices } = compileWaybar({
    entry: 'config.jsonc',
    files: {
      'config.jsonc': `{
        // Home desktop
        "output": ["DP-1", "DP-2"],
        "include": ["~/.config/waybar/modules.jsonc", "https://example.test/modules.jsonc"],
        "modules-left": ["sway/workspaces"],
        "modules-right": ["clock", "pulseaudio", "custom/toggle"],
        "clock": { "format": "{:%H:%M}" },
        "sway/workspaces": { "persistent-workspaces": { "DP-1": [1, 2], "DP-2": [3] } },
      }`,
      'modules.jsonc': `{
        "clock": { "format": "{:%H:%M:%S}", "tooltip": false, "on-click": "do-not-run" },
        "pulseaudio": { "format": "{volume}%", "on-click-right": "do-not-run" },
        "custom/toggle": { "format": "{text} // ready", "exec": "do-not-run", "menu-actions": { "toggle": "do-not-run" } },
      }`,
      'style.css': '@import "mocha.css"; #pulseaudio { color: @text; background-image: url("file:///private.png"); }',
      'mocha.css': '@define-color text #cdd6f4;',
    },
  }, '');

  expect(JSON.parse(files['config.jsonc'])).toEqual({
    'modules-left': ['hyprland/workspaces'],
    'modules-center': [],
    'modules-right': ['clock', 'custom/preview-pulseaudio', 'custom/toggle'],
    'hyprland/workspaces': { 'persistent-workspaces': { '1': [], '2': [], '3': [] } },
    clock: { format: '{:%H:%M}', tooltip: false },
    'custom/preview-pulseaudio': { format: '65%', interval: 1, tooltip: false },
    'custom/toggle': { format: 'toggle // ready', interval: 1, tooltip: false },
  });
  expect(files['style.css']).toBe('@define-color text #cdd6f4; #custom-preview-pulseaudio { color: @text; background-image: none; }');
  expect(notices).toContain('Commands disabled in custom/toggle.');
  expect(notices).toContain('Config include is unavailable: https://example.test/modules.jsonc');
});

test('keeps separate top and bottom bars and rejects out-of-folder filenames', () => {
  const { files } = compileWaybar({
    entry: 'config',
    files: { config: `[
      { "position": "top", "modules-right": ["clock"] },
      { "position": "bottom", "modules-left": ["group/controls"], "group/controls": { "modules": ["custom/power"] },
        "custom/power": { "format": "Power", "on-click": "do-not-run" } },
    ]` },
  }, 'window#waybar { color: white; }');
  expect(JSON.parse(files['config.jsonc']).map(({ position }: { position: string }) => position)).toEqual(['top', 'bottom']);
  expect(files['config.jsonc']).toContain('"modules": [\n        "custom/power"');
  expect(files['config.jsonc']).not.toContain('do-not-run');
  expect(readWaybarSource({ entry: 'config', files: { config: '{}', '../extra.css': '' } })).toBeUndefined();
});
