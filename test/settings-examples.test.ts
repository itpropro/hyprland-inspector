import { expect, test } from 'bun:test';
import { appearanceDiffLua, appearanceLua, defaults, keys } from '../src/appearance';
import { inspectSource } from '../src/config';
import { examples } from '../src/examples';
import { fromHash, makeLink, readSnapshot } from '../src/share';

test('parses tiling, shadow, dimming, and behavior settings from Lua and Hyprlang', () => {
  const luaResult = inspectSource({
    format: 'lua',
    name: 'hyprland.lua',
    text: `
      hl.config({
        general = { layout = "scrolling", resize_on_border = true, snap = { enabled = true } },
        decoration = {
          rounding = 14,
          rounding_power = 4,
          dim_inactive = true,
          dim_strength = 0.25,
          blur = { enabled = true, vibrancy = 0.3 },
          shadow = { enabled = true, range = 12, render_power = 2, sharp = true, color = 0xee123456 },
        },
        scrolling = { column_width = 0.65, direction = "left", focus_fit_method = 0, fullscreen_on_one_column = false, wrap_focus = false },
        dwindle = { default_split_ratio = 1.2, force_split = 2, preserve_split = true, smart_split = true, split_width_multiplier = 1.35 },
        master = { mfact = 0.62, orientation = "center", new_status = "master", new_on_top = true },
        animations = { enabled = false },
        misc = { animate_manual_resizes = true },
        input = { follow_mouse = 2 },
      })
    `,
  });
  expect(luaResult.error).toBe('');
  expect(luaResult.appearance).toMatchObject({
    layout: 'scrolling',
    resizeOnBorder: true,
    snapFloating: true,
    rounding: 14,
    roundingPower: 4,
    dimInactive: true,
    dimStrength: 0.25,
    blurVibrancy: 0.3,
    shadow: true,
    shadowRange: 12,
    shadowRenderPower: 2,
    shadowSharp: true,
    shadowColor: '#123456',
    scrollingColumnWidth: 0.65,
    scrollingDirection: 'left',
    scrollingFocusFitMethod: 0,
    scrollingFullscreenOnOneColumn: false,
    scrollingWrapFocus: false,
    dwindleSplitRatio: 1.2,
    dwindleForceSplit: 2,
    dwindlePreserveSplit: true,
    dwindleSmartSplit: true,
    dwindleSplitWidthMultiplier: 1.35,
    masterMfact: 0.62,
    masterOrientation: 'center',
    masterNewStatus: 'master',
    masterNewOnTop: true,
    animations: false,
    animateManualResizes: true,
    followMouse: 2,
  });

  const confResult = inspectSource({
    format: 'conf',
    name: 'hyprland.conf',
    text: `
      general {
        layout = master
        resize_on_border = yes
        snap {
          enabled = true
        }
      }
      decoration {
        rounding_power = 4.0
        dim_inactive = true
        dim_strength = 0.35
        shadow {
          enabled = false
          range = 16
          color = rgba(abcdefee)
        }
      }
      master {
        mfact = 0.6
        orientation = right
        new_status = inherit
      }
      scrolling {
        column_width = 0.75
        direction = down
        focus_fit_method = 2
      }
      animations {
        enabled = no
      }
      input {
        follow_mouse = 0
      }
    `,
  });
  expect(confResult.appearance).toMatchObject({
    layout: 'master',
    resizeOnBorder: true,
    snapFloating: true,
    roundingPower: 4,
    dimInactive: true,
    dimStrength: 0.35,
    shadow: false,
    shadowRange: 16,
    shadowColor: '#abcdef',
    masterMfact: 0.6,
    masterOrientation: 'right',
    masterNewStatus: 'inherit',
    scrollingColumnWidth: 0.75,
    scrollingDirection: 'down',
    scrollingFocusFitMethod: 2,
    animations: false,
    followMouse: 0,
  });
});

test('emits typed Lua config and preserves backwards compatibility with partial snapshots', async () => {
  const custom = { ...defaults, layout: 'scrolling' as const, scrollingColumnWidth: 0.6, dwindleForceSplit: 2, shadowColor: '#223344', followMouse: 0 };
  const lua = appearanceLua(custom);
  expect(lua).toContain('["general.layout"] = "scrolling"');
  expect(lua).toContain('["dwindle.force_split"] = 2');
  expect(lua).toContain('["input.follow_mouse"] = 0');
  expect(lua).toContain('["decoration.shadow.color"] = "rgba(223344ee)"');

  const roundTrip = inspectSource({ format: 'lua', name: 'hyprland.lua', text: lua });
  expect(roundTrip.error).toBe('');
  expect(roundTrip.appearance).toEqual(custom);

  const link = await makeLink('https://example.org/', { version: 1, appearance: custom });
  expect((await fromHash(new URL(link).hash))?.appearance).toEqual(custom);

  // Older snapshots containing only the original 11 keys still load with defaults for newer keys.
  const legacy = readSnapshot(JSON.stringify({
    version: 1,
    appearance: {
      activeOpacity: 0.9, inactiveOpacity: 0.7, blur: true, blurSize: 10, blurPasses: 2,
      rounding: 8, borderSize: 2, activeBorder: '#9fead8', inactiveBorder: '#546584', innerGap: 6, outerGap: 12,
    },
  }));
  expect(legacy.appearance.layout).toBe('dwindle');
  expect(legacy.appearance.rounding).toBe(8);
  expect(legacy.appearance.shadow).toBe(true);
});

test('every built-in example parses cleanly and matches its declared settings', () => {
  expect(examples.length).toBeGreaterThanOrEqual(6);
  for (const example of examples) {
    expect(example.source).toBeDefined();
    const parsed = inspectSource(example.source!);
    expect(parsed.error).toBe('');
    for (const key of keys) {
      if (parsed.found.includes(key)) {
        expect(parsed.appearance[key]).toBe(example.appearance[key]);
      }
    }
  }
});

test('appearanceDiffLua emits only changed keys and returns empty string when unchanged', () => {
  expect(appearanceDiffLua(defaults, { ...defaults })).toBe('');
  const diff = appearanceDiffLua(defaults, { ...defaults, activeOpacity: 0.75, borderSize: 3 });
  expect(diff).toContain('["decoration.active_opacity"] = 0.75');
  expect(diff).toContain('["general.border_size"] = 3');
  expect(diff).not.toContain('decoration.blur.enabled');
  expect(diff).not.toContain('general.col.active_border');
});
