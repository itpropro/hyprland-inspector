import { expect, test } from 'bun:test';
import { defaults } from '../src/appearance';
import { formatRemoteHash, importRemote, parseRemoteHash, parseRemoteInput, withRemoteHashSession } from '../src/remote-import';
import { fromHash, makeLink, makeRemoteLink, readSnapshot } from '../src/share';
import { waybarDefaults } from '../src/status-bars';
import { compileWaybar } from '../src/waybar-config';

function mockFetch(routes: Record<string, string | object>, requested: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    requested.push(url);
    const body = routes[url];
    if (body === undefined) return new Response('Not Found', { status: 404 });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
}

test('parses GitHub repos, subpaths, Gists, HTTPS URLs, and rejects unsafe inputs', () => {
  expect(parseRemoteInput('alice/dots')).toEqual({ kind: 'gh', owner: 'alice', repo: 'dots' });
  expect(parseRemoteInput('https://github.com/alice/dots/tree/main/config/V1.1')).toEqual({
    kind: 'gh', owner: 'alice', repo: 'dots', ref: 'main', path: 'config/V1.1',
  });
  expect(parseRemoteInput('https://raw.githubusercontent.com/alice/dots/dev/hypr/hyprland.lua')).toEqual({
    kind: 'gh', owner: 'alice', repo: 'dots', ref: 'dev', path: 'hypr/hyprland.lua',
  });
  expect(parseRemoteInput('https://gist.github.com/alice/0123456789abcdef0123456789abcdef')).toEqual({
    kind: 'gist', id: '0123456789abcdef0123456789abcdef',
  });
  expect(parseRemoteInput('0123456789abcdef0123456789abcdef')).toEqual({
    kind: 'gist', id: '0123456789abcdef0123456789abcdef',
  });
  expect(parseRemoteInput('gist:0123456789abcdef0123456789abcdef')).toEqual({
    kind: 'gist', id: '0123456789abcdef0123456789abcdef',
  });
  expect(parseRemoteInput('https://example.org/rice/preview.json')).toEqual({
    kind: 'url', url: 'https://example.org/rice/preview.json',
  });

  expect(formatRemoteHash({ kind: 'gh', owner: 'alice', repo: 'dots', ref: 'main', path: 'config/V1.1' }))
    .toBe('#gh=alice/dots@main/config/V1.1');
  expect(parseRemoteHash('#gh=alice/dots@main/config/V1.1')).toEqual({
    kind: 'gh', owner: 'alice', repo: 'dots', ref: 'main', path: 'config/V1.1',
  });

  expect(parseRemoteInput('http://insecure.example/hyprland.conf')).toBeUndefined();
  expect(parseRemoteInput('alice/dots/../secret')).toBeUndefined();
  expect(parseRemoteHash('#url=javascript:alert(1)')).toBeUndefined();
});

test('imports a real-world GitHub repo with sourced Hyprlang, symlinks, extensionless Waybar includes, and ignores unused themes and templates', async () => {
  const rawBase = 'https://raw.githubusercontent.com/alice/dots/HEAD';
  const fetched: string[] = [];
  const fetchFn = mockFetch({
    'https://api.github.com/repos/alice/dots/git/trees/HEAD?recursive=1': {
      tree: [
        { type: 'blob', mode: '100644', size: 120, path: '.config/matugen/templates/hyprland.lua' },
        { type: 'blob', mode: '100644', size: 120, path: '.config/hypr/hyprland.conf' },
        { type: 'blob', mode: '100644', size: 180, path: '.config/hypr/configs/look.conf' },
        { type: 'blob', mode: '100644', size: 180, path: '.config/hypr/animations/01 - bad name.conf' },
        { type: 'blob', mode: '100644', size: 90, path: '.config/hypr/hyprlock.conf' },
        { type: 'blob', mode: '120000', size: 48, path: '.config/waybar/config' },
        { type: 'blob', mode: '100644', size: 220, path: '.config/waybar/configs/Custom' },
        { type: 'blob', mode: '100644', size: 120, path: '.config/waybar/Modules' },
        { type: 'blob', mode: '120000', size: 52, path: '.config/waybar/style.css' },
        { type: 'blob', mode: '100644', size: 120, path: '.config/waybar/style/[Dark] Theme.css' },
        { type: 'blob', mode: '100644', size: 60, path: '.config/waybar/wallust/colors-waybar.css' },
        { type: 'blob', mode: '100644', size: 50000, path: '.config/waybar/style/Unused-Theme.css' },
      ],
    },
    [`${rawBase}/.config/hypr/hyprland.conf`]: '$configs = $HOME/.config/hypr/configs # path\nsource = $configs/look.conf # appearance\n',
    [`${rawBase}/.config/hypr/configs/look.conf`]: 'general {\n  gaps_in = 4, 8\n  gaps_out = 6, 12, 6, 12\n  border_size = 3\n  col.active_border = rgb(16, 32, 48)\n}\ndecoration {\n  rounding = 14\n}\n',
    [`${rawBase}/.config/hypr/hyprlock.conf`]: 'label { text = $TIME }\n',
    [`${rawBase}/.config/waybar/config`]: '/home/alice/.config/waybar/configs/Custom',
    [`${rawBase}/.config/waybar/configs/Custom`]: '{ "include": ["$HOME/.config/waybar/Modules"], "modules-left": ["hyprland/workspaces"], "modules-right": ["clock"] }',
    [`${rawBase}/.config/waybar/Modules`]: '{ "clock": { "format": "{:%H:%M}" } }',
    [`${rawBase}/.config/waybar/style.css`]: '/home/alice/.config/waybar/style/[Dark] Theme.css',
    [`${rawBase}/.config/waybar/style/%5BDark%5D%20Theme.css`]: '@import "../wallust/colors-waybar.css";\nwindow#waybar { color: @fg; }\n',
    [`${rawBase}/.config/waybar/wallust/colors-waybar.css`]: '@define-color fg #eef2f7;\n',
  }, fetched);

  const result = await importRemote({ kind: 'gh', owner: 'alice', repo: 'dots' }, fetchFn);
  expect(result.shareHash).toBe('#gh=alice/dots');
  expect(result.warnings).toEqual([]);
  expect(result.source?.format).toBe('conf');
  expect(result.source?.modules?.map(m => m.name)).toEqual(['configs/look.conf']);
  expect(result.source?.companions?.map(c => c.name)).toEqual(['hyprlock.conf']);
  expect(result.appearance).toMatchObject({
    innerGap: 4, outerGap: 6, borderSize: 3, rounding: 14, activeBorder: '#102030',
  });
  expect(result.waybar?.entry).toBe('config');
  expect(result.waybar?.style).toBe('style.css');
  expect(Object.keys(result.waybar?.files ?? {}).sort()).toEqual(['Modules', 'config', 'style.css', 'wallust/colors-waybar.css']);
  const compiled = compileWaybar(result.waybar!, waybarDefaults.files['style.css']);
  expect(compiled.files['style.css']).toContain('@define-color fg #eef2f7;');
  expect(fetched.some(url => url.includes('Unused-Theme.css') || url.includes('matugen') || url.includes('bad%20name'))).toBe(false);
});

test('imports multi-file Gists and snapshot Gists without misclassifying README files', async () => {
  const gistId = '0123456789abcdef0123456789abcdef';
  const rawResult = await importRemote({ kind: 'gist', id: gistId }, mockFetch({
    [`https://api.github.com/gists/${gistId}`]: {
      description: 'My Hyprland rice',
      files: {
        README: { content: 'My personal dotfiles notes.' },
        'hyprland.lua': { content: 'local c = require("palette")\nhl.config({ decoration = { rounding = c.r } })' },
        'palette.lua': { content: 'return { r = 9 }' },
        'config.jsonc': { content: '{ "modules-right": ["clock"] }' },
        'style.css': { content: 'window#waybar { background: #111; }' },
      },
    },
  }));
  expect(rawResult.name).toBe('My Hyprland rice');
  expect(rawResult.isSnapshot).toBeUndefined();
  expect(rawResult.appearance.rounding).toBe(9);
  expect(Object.keys(rawResult.waybar?.files ?? {}).sort()).toEqual(['config.jsonc', 'style.css']);

  const snapResult = await importRemote({ kind: 'gist', id: gistId }, mockFetch({
    [`https://api.github.com/gists/${gistId}`]: {
      description: 'Exported snapshot',
      files: {
        'hyprland-preview.json': {
          content: JSON.stringify({
            version: 1,
            appearance: { ...defaults, rounding: 16 },
            workspaceRules: [{ selector: '2', layout: 'master' }],
          }),
        },
      },
    },
  }));
  expect(snapResult.isSnapshot).toBe(true);
  expect(snapResult.appearance.rounding).toBe(16);
  expect(snapResult.workspaceRules).toEqual([{ selector: '2', layout: 'master' }]);

  const suiteResult = await importRemote({ kind: 'gist', id: gistId }, mockFetch({
    [`https://api.github.com/gists/${gistId}`]: {
      description: 'Full desktop styling',
      files: {
        'hyprland.lua': { content: 'hl.config({ decoration = { rounding = 10, active_opacity = 1.0, inactive_opacity = 0.8 } })' },
        'hyprpaper.conf': { content: 'splash = false\nwallpaper {\n  monitor =\n  fit_mode = cover\n}\n' },
        'hyprlock.conf': { content: 'background {\n  blur_passes = 3\n  brightness = 0.8\n}\n' },
        'mocha.css': { content: '@define-color text #cdd6f4;\n' },
        'starship.toml': { content: 'add_newline = false\n' },
        'tuigreet.toml': { content: '[theme]\ntext = "cyan"\nborder = "magenta"\n' },
        'waybar-config.jsonc': { content: '{ "modules-left": ["hyprland/workspaces"], "modules-right": ["clock"] }' },
        'waybar.css': { content: '@import "mocha.css";\nwindow#waybar { color: @text; }\n' },
      },
    },
  }));
  expect(suiteResult.source?.companions?.map(c => c.name).sort()).toEqual(['hyprlock.conf', 'hyprpaper.conf']);
  expect(suiteResult.waybar?.entry).toBe('waybar-config.jsonc');
  expect(suiteResult.waybar?.style).toBe('waybar.css');
  expect(suiteResult.greeter?.toml).toContain('border = "magenta"');

  const companionOnly = await importRemote({ kind: 'gist', id: gistId }, mockFetch({
    [`https://api.github.com/gists/${gistId}`]: {
      description: 'Lock and wallpaper',
      files: {
        'hyprlock.conf': { content: 'background {\n  blur_passes = 3\n}\n' },
        'hyprpaper.conf': { content: 'splash = false\n' },
      },
    },
  }));
  expect(companionOnly.source?.companions?.map(c => c.name).sort()).toEqual(['hyprlock.conf', 'hyprpaper.conf']);
});

test('round-trips compact deflate-raw preview links and canonical remote links', async () => {
  const snapshot = {
    version: 1 as const,
    appearance: { ...defaults, rounding: 18, activeBorder: '#ff8800' },
    source: {
      format: 'lua' as const,
      name: 'hyprland.lua',
      text: 'require("settings/look")',
      modules: [{ name: 'settings/look.lua', text: 'hl.config({ decoration = { rounding = 18 } })' }],
    },
    waybar: {
      entry: 'config.jsonc',
      style: 'style.css',
      files: {
        'config.jsonc': '{ "modules-right": ["clock"] }',
        'style.css': 'window#waybar { color: #fff; }',
      },
    },
    output: { width: 2560, height: 1440, scale: 1.25 },
    statusBar: 'waybar' as const,
    greeterAtBoot: true,
  };
  const link = await makeLink('https://example.org/inspector/', snapshot);
  expect(link).toContain('#preview=');
  expect(await fromHash(new URL(link).hash)).toEqual(snapshot);

  expect(() => readSnapshot(JSON.stringify({ version: 1, appearance: defaults, output: { width: 99999, height: 1080, scale: 1 } }))).toThrow('invalid display');
  expect(() => readSnapshot(JSON.stringify({ version: 1, appearance: defaults, statusBar: 'polybar' }))).toThrow('invalid status bar');
  expect(() => readSnapshot(JSON.stringify({ version: 1, appearance: defaults, greeterAtBoot: 'yes' }))).toThrow('invalid greeter');

  expect(makeRemoteLink('https://example.org/inspector/#old', '#gh=alice/dots')).toBe('https://example.org/inspector/#gh=alice/dots');

  expect(parseRemoteHash('#gist=0123456789abcdef0123456789abcdef&output=1920x1080&greeter=1&bar=waybar')).toEqual({
    kind: 'gist',
    id: '0123456789abcdef0123456789abcdef',
    output: { width: 1920, height: 1080, scale: 1 },
    greeterAtBoot: true,
    statusBar: 'waybar',
  });
  expect(parseRemoteHash('#gh=alice/dots&output=2560x1440@1.25&greeter=0&bar=off')).toEqual({
    kind: 'gh',
    owner: 'alice',
    repo: 'dots',
    output: { width: 2560, height: 1440, scale: 1.25 },
    greeterAtBoot: false,
    statusBar: 'off',
  });
  expect(withRemoteHashSession('#gist=0123456789abcdef0123456789abcdef&output=1280x800', {
    output: { width: 1920, height: 1080, scale: 1 },
    greeterAtBoot: true,
    statusBar: 'waybar',
  })).toBe('#gist=0123456789abcdef0123456789abcdef&output=1920x1080&greeter=1&bar=waybar');
  expect(withRemoteHashSession('#gist=0123456789abcdef0123456789abcdef&greeter=1', {
    output: { width: 1920, height: 1080, scale: 1 },
    greeterAtBoot: false,
    statusBar: 'off',
  })).toBe('#gist=0123456789abcdef0123456789abcdef&output=1920x1080&greeter=0&bar=off');
  expect(formatRemoteHash({
    kind: 'gist',
    id: '0123456789abcdef0123456789abcdef',
    output: { width: 1920, height: 1080, scale: 1 },
    greeterAtBoot: true,
    statusBar: 'waybar',
  })).toBe('#gist=0123456789abcdef0123456789abcdef&output=1920x1080&greeter=1&bar=waybar');

  // Verify snapshot explicitly preserves disabled greeterAtBoot: false
  const disabledGreeterLink = await makeLink('https://example.org/inspector/', { ...snapshot, greeterAtBoot: false });
  expect((await fromHash(new URL(disabledGreeterLink).hash))?.greeterAtBoot).toBe(false);
});
