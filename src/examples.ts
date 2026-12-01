import { appearanceLua, defaults, sample, type Appearance } from './appearance';
import { lockConfig, paperConfig } from './companion-config';
import type { Snapshot } from './share';

const scrollingLook: Appearance = {
  ...sample,
  layout: 'scrolling',
  innerGap: 8,
  outerGap: 16,
  rounding: 12,
  roundingPower: 4,
  borderSize: 2,
  activeBorder: '#7dd3fc',
  inactiveBorder: '#475569',
  activeOpacity: 0.96,
  inactiveOpacity: 0.86,
  dimInactive: true,
  dimStrength: 0.15,
  blur: true,
  blurSize: 8,
  blurPasses: 2,
  blurVibrancy: 0.2,
  shadow: true,
  shadowRange: 10,
  shadowRenderPower: 3,
  resizeOnBorder: true,
  scrollingColumnWidth: 0.5,
  scrollingDirection: 'right',
  scrollingFocusFitMethod: 1,
  scrollingFullscreenOnOneColumn: true,
  scrollingWrapFocus: true,
};

const dwindleLook: Appearance = {
  ...sample,
  layout: 'dwindle',
  innerGap: 6,
  outerGap: 14,
  rounding: 10,
  roundingPower: 4,
  borderSize: 2,
  activeBorder: '#9fead8',
  inactiveBorder: '#546584',
  activeOpacity: 0.94,
  inactiveOpacity: 0.82,
  dimInactive: true,
  dimStrength: 0.2,
  shadow: true,
  shadowRange: 8,
  shadowRenderPower: 3,
  resizeOnBorder: true,
  snapFloating: true,
  dwindleSplitRatio: 1,
  dwindleForceSplit: 0,
  dwindlePreserveSplit: true,
  dwindleSmartSplit: true,
  dwindleSplitWidthMultiplier: 1,
};

const masterLook: Appearance = {
  ...sample,
  layout: 'master',
  innerGap: 8,
  outerGap: 16,
  rounding: 12,
  roundingPower: 2,
  borderSize: 2,
  activeBorder: '#f5c2e7',
  inactiveBorder: '#585b70',
  activeOpacity: 0.95,
  inactiveOpacity: 0.8,
  shadow: true,
  shadowRange: 12,
  shadowRenderPower: 3,
  resizeOnBorder: true,
  snapFloating: true,
  masterMfact: 0.55,
  masterOrientation: 'center',
  masterNewStatus: 'slave',
  masterNewOnTop: false,
};

const monocleLook: Appearance = {
  ...defaults,
  layout: 'monocle',
  innerGap: 0,
  outerGap: 8,
  rounding: 6,
  roundingPower: 2,
  borderSize: 1,
  activeBorder: '#ffca92',
  inactiveBorder: '#444444',
  activeOpacity: 1,
  inactiveOpacity: 1,
  blur: false,
  shadow: false,
  animations: false,
  followMouse: 1,
};

const multiStrategyLook: Appearance = {
  ...sample,
  layout: 'scrolling',
  innerGap: 8,
  outerGap: 14,
  rounding: 12,
  roundingPower: 3,
  borderSize: 2,
  activeBorder: '#9fead8',
  inactiveBorder: '#546584',
  dimInactive: true,
  dimStrength: 0.15,
  resizeOnBorder: true,
  snapFloating: true,
  dwindlePreserveSplit: true,
  masterMfact: 0.58,
  masterOrientation: 'left',
  scrollingColumnWidth: 0.5,
  scrollingDirection: 'right',
  scrollingFocusFitMethod: 1,
  scrollingFullscreenOnOneColumn: true,
  scrollingWrapFocus: true,
};

const docsDefaultLook: Appearance = {
  ...defaults,
  layout: 'dwindle',
  innerGap: 5,
  outerGap: 20,
  borderSize: 2,
  activeBorder: '#33ccff',
  inactiveBorder: '#595959',
  rounding: 10,
  roundingPower: 2,
  activeOpacity: 1,
  inactiveOpacity: 1,
  shadow: true,
  shadowRange: 4,
  shadowRenderPower: 3,
  shadowColor: '#1a1a1a',
  blur: true,
  blurSize: 3,
  blurPasses: 1,
  blurVibrancy: 0.17,
  animations: true,
  dwindlePreserveSplit: true,
  masterNewStatus: 'master',
};

const splitLook: Appearance = {
  ...sample,
  rounding: 16,
  activeBorder: '#85bcff',
  innerGap: 12,
};

export const examples: ReadonlyArray<Omit<Snapshot, 'version'> & { name: string }> = [
  {
    name: 'Scrolling tape (docs)',
    appearance: scrollingLook,
    source: {
      format: 'lua',
      name: 'hyprland.lua',
      text: `-- Infinite scrolling tape layout (Hyprland docs)
-- Open 3+ terminals (Super + Q) and test column navigation, resizing, and fit modes.
hl.config({
  general = {
    layout = "scrolling",
    gaps_in = 8,
    gaps_out = 16,
    border_size = 2,
    resize_on_border = true,
    col = {
      active_border = "rgb(7dd3fc)",
      inactive_border = "rgb(475569)",
    },
  },
  decoration = {
    rounding = 12,
    rounding_power = 4,
    active_opacity = 0.96,
    inactive_opacity = 0.86,
    dim_inactive = true,
    dim_strength = 0.15,
    blur = { enabled = true, size = 8, passes = 2, vibrancy = 0.2 },
    shadow = { enabled = true, range = 10, render_power = 3, color = "rgba(1a1a1aee)" },
  },
  scrolling = {
    column_width = 0.5,
    explicit_column_widths = "0.333, 0.5, 0.667, 1.0",
    direction = "right",
    focus_fit_method = 1,
    fullscreen_on_one_column = true,
    wrap_focus = true,
    wrap_swapcol = true,
  },
  animations = { enabled = true },
})

hl.curve("scrollSpring", { type = "spring", mass = 1, stiffness = 260, damping = 26 })
hl.animation({ leaf = "windows", enabled = true, speed = 4.5, spring = "scrollSpring" })

-- Scrolling layout keybinds from the Hyprland docs
hl.bind("SUPER + period", hl.dsp.layout("move +col"))
hl.bind("SUPER + comma", hl.dsp.layout("move -col"))
hl.bind("SUPER + R", hl.dsp.layout("colresize +conf"))
hl.bind("SUPER + SHIFT + R", hl.dsp.layout("colresize -conf"))
hl.bind("SUPER + SHIFT + left", hl.dsp.layout("swapcol l"))
hl.bind("SUPER + SHIFT + right", hl.dsp.layout("swapcol r"))
hl.bind("SUPER + P", hl.dsp.layout("promote"))
hl.bind("SUPER + F", hl.dsp.layout("fit active"))
hl.bind("SUPER + SHIFT + F", hl.dsp.layout("fit all"))
hl.bind("SUPER + T", hl.dsp.layout("togglefit"))
`,
    },
  },
  {
    name: 'Dwindle BSP (smart split)',
    appearance: dwindleLook,
    source: {
      format: 'lua',
      name: 'hyprland.lua',
      text: `-- Dynamic binary-tree tiling with smart_split & resize submap (Hyprland docs)
hl.config({
  general = {
    layout = "dwindle",
    gaps_in = 6,
    gaps_out = 14,
    border_size = 2,
    resize_on_border = true,
    snap = { enabled = true, respect_gaps = true },
    col = {
      active_border = "rgb(9fead8)",
      inactive_border = "rgb(546584)",
    },
  },
  decoration = {
    rounding = 10,
    rounding_power = 4,
    active_opacity = 0.94,
    inactive_opacity = 0.82,
    dim_inactive = true,
    dim_strength = 0.2,
    blur = { enabled = true, size = 12, passes = 1, vibrancy = 0.17 },
    shadow = { enabled = true, range = 8, render_power = 3, color = "rgba(1a1a1aee)" },
  },
  dwindle = {
    default_split_ratio = 1.0,
    force_split = 0,
    preserve_split = true,
    smart_split = true,
    smart_resizing = true,
    split_width_multiplier = 1.0,
  },
  animations = { enabled = true },
})

-- Dwindle layout binds
hl.bind("SUPER + J", hl.dsp.layout("togglesplit"))
hl.bind("SUPER + SHIFT + J", hl.dsp.layout("swapsplit"))
hl.bind("SUPER + SHIFT + Return", hl.dsp.layout("movetoroot"))
hl.bind("SUPER + P", hl.dsp.window.pseudo())
hl.bind("SUPER + SHIFT + left", hl.dsp.window.swap({ direction = "l" }))
hl.bind("SUPER + SHIFT + right", hl.dsp.window.swap({ direction = "r" }))
hl.bind("SUPER + SHIFT + up", hl.dsp.window.swap({ direction = "u" }))
hl.bind("SUPER + SHIFT + down", hl.dsp.window.swap({ direction = "d" }))

-- Resize submap (Super + Alt + R, arrows to resize, Esc to exit)
hl.bind("SUPER + ALT + R", hl.dsp.submap("resize"))
hl.define_submap("resize", function()
  hl.bind("right", hl.dsp.window.resize({ x = 20, y = 0 }), { repeating = true })
  hl.bind("left", hl.dsp.window.resize({ x = -20, y = 0 }), { repeating = true })
  hl.bind("up", hl.dsp.window.resize({ x = 0, y = -20 }), { repeating = true })
  hl.bind("down", hl.dsp.window.resize({ x = 0, y = 20 }), { repeating = true })
  hl.bind("Escape", hl.dsp.submap("reset"))
end)
`,
    },
  },
  {
    name: 'Master & stack (centered)',
    appearance: masterLook,
    source: {
      format: 'lua',
      name: 'hyprland.lua',
      text: `-- Master & stack layout with centered master orientation (Hyprland docs)
-- Open 3+ terminals (Super + Q) to see the centered master column with side stacks.
hl.config({
  general = {
    layout = "master",
    gaps_in = 8,
    gaps_out = 16,
    border_size = 2,
    resize_on_border = true,
    snap = { enabled = true, respect_gaps = true },
    col = {
      active_border = "rgb(f5c2e7)",
      inactive_border = "rgb(585b70)",
    },
  },
  decoration = {
    rounding = 12,
    rounding_power = 2,
    active_opacity = 0.95,
    inactive_opacity = 0.8,
    blur = { enabled = true, size = 12, passes = 1, vibrancy = 0.17 },
    shadow = { enabled = true, range = 12, render_power = 3, color = "rgba(1a1a1aee)" },
  },
  master = {
    mfact = 0.55,
    orientation = "center",
    new_status = "slave",
    new_on_top = false,
    slave_count_for_center_master = 2,
  },
  animations = { enabled = true },
})

-- Master layout binds from the Hyprland docs
hl.bind("SUPER + Return", hl.dsp.layout("swapwithmaster"))
hl.bind("SUPER + M", hl.dsp.layout("focusmaster"))
hl.bind("SUPER + I", hl.dsp.layout("addmaster"))
hl.bind("SUPER + D", hl.dsp.layout("removemaster"))
hl.bind("SUPER + O", hl.dsp.layout("orientationnext"))
hl.bind("SUPER + bracketleft", hl.dsp.layout("mfact -0.05"))
hl.bind("SUPER + bracketright", hl.dsp.layout("mfact +0.05"))
hl.bind("SUPER + J", hl.dsp.layout("rollnext"))
hl.bind("SUPER + K", hl.dsp.layout("rollprev"))
`,
    },
  },
  {
    name: 'Monocle focus (minimal)',
    appearance: monocleLook,
    source: {
      format: 'lua',
      name: 'hyprland.lua',
      text: `-- Distraction-free monocle layout with zero animations/blur (Hyprland docs)
-- Open multiple terminals (Super + Q) and cycle the stack with Super + J / K or Super + Tab.
hl.config({
  general = {
    layout = "monocle",
    gaps_in = 0,
    gaps_out = 8,
    border_size = 1,
    col = {
      active_border = "rgb(ffca92)",
      inactive_border = "rgb(444444)",
    },
  },
  decoration = {
    rounding = 6,
    rounding_power = 2,
    active_opacity = 1.0,
    inactive_opacity = 1.0,
    blur = { enabled = false },
    shadow = { enabled = false },
  },
  animations = { enabled = false },
  input = { follow_mouse = 1 },
})

hl.bind("SUPER + J", hl.dsp.layout("cyclenext"))
hl.bind("SUPER + K", hl.dsp.layout("cycleprev"))
hl.bind("SUPER + Tab", hl.dsp.layout("cyclenext"))
hl.bind("SUPER + SHIFT + Tab", hl.dsp.layout("cycleprev"))
hl.bind("SUPER + F", hl.dsp.window.fullscreen())
`,
    },
  },
  {
    name: 'Multi-strategy workspaces',
    appearance: multiStrategyLook,
    source: {
      format: 'lua',
      name: 'hyprland.lua',
      text: `-- Compare all 4 Hyprland tiling strategies on workspaces 1-4:
-- WS 1: Scrolling · WS 2: Dwindle · WS 3: Master · WS 4: Monocle
require("tiling")
require("keybinds")
`,
      modules: [
        {
          name: 'tiling.lua',
          text: `hl.config({
  general = {
    layout = "scrolling",
    gaps_in = 8,
    gaps_out = 14,
    border_size = 2,
    resize_on_border = true,
    snap = { enabled = true, respect_gaps = true },
    col = {
      active_border = "rgb(9fead8)",
      inactive_border = "rgb(546584)",
    },
  },
  decoration = {
    rounding = 12,
    rounding_power = 3,
    active_opacity = 0.88,
    inactive_opacity = 0.68,
    dim_inactive = true,
    dim_strength = 0.15,
    blur = { enabled = true, size = 12, passes = 1, vibrancy = 0.17 },
    shadow = { enabled = true, range = 4, render_power = 3, color = "rgba(1a1a1aee)" },
  },
  dwindle = {
    preserve_split = true,
    smart_split = false,
    default_split_ratio = 1.0,
  },
  master = {
    mfact = 0.58,
    orientation = "left",
    new_status = "slave",
  },
  scrolling = {
    column_width = 0.5,
    explicit_column_widths = "0.333, 0.5, 0.667, 1.0",
    direction = "right",
    focus_fit_method = 1,
    fullscreen_on_one_column = true,
    wrap_focus = true,
  },
  animations = { enabled = true },
})

-- Keep all 4 strategy workspaces ready in the workspace switcher
hl.workspace_rule({ workspace = "1", layout = "scrolling", persistent = true })
hl.workspace_rule({ workspace = "2", layout = "dwindle", persistent = true })
hl.workspace_rule({ workspace = "3", layout = "master", persistent = true })
hl.workspace_rule({ workspace = "4", layout = "monocle", persistent = true })
`,
        },
        {
          name: 'keybinds.lua',
          text: `-- Scrolling (WS 1)
hl.bind("SUPER + period", hl.dsp.layout("move +col"))
hl.bind("SUPER + comma", hl.dsp.layout("move -col"))
hl.bind("SUPER + R", hl.dsp.layout("colresize +conf"))
hl.bind("SUPER + F", hl.dsp.layout("fit active"))

-- Dwindle (WS 2)
hl.bind("SUPER + J", hl.dsp.layout("togglesplit"))
hl.bind("SUPER + SHIFT + J", hl.dsp.layout("swapsplit"))

-- Master (WS 3)
hl.bind("SUPER + Return", hl.dsp.layout("swapwithmaster"))
hl.bind("SUPER + O", hl.dsp.layout("orientationnext"))

-- Monocle (WS 4)
hl.bind("SUPER + Tab", hl.dsp.layout("cyclenext"))
hl.bind("SUPER + SHIFT + Tab", hl.dsp.layout("cycleprev"))
`,
        },
      ],
    },
    workspaceRules: [
      { selector: '1', layout: 'scrolling' },
      { selector: '2', layout: 'dwindle' },
      { selector: '3', layout: 'master' },
      { selector: '4', layout: 'monocle' },
    ],
  },
  {
    name: 'Hyprland default look (docs)',
    appearance: docsDefaultLook,
    source: {
      format: 'lua',
      name: 'hyprland.lua',
      text: `-- Official Hyprland 0.57 default look, curves, and animations
hl.config({
  general = {
    gaps_in = 5,
    gaps_out = 20,
    border_size = 2,
    col = {
      active_border = { colors = { "rgba(33ccffee)", "rgba(00ff99ee)" }, angle = 45 },
      inactive_border = "rgba(595959aa)",
    },
    resize_on_border = false,
    layout = "dwindle",
  },
  decoration = {
    rounding = 10,
    rounding_power = 2,
    active_opacity = 1.0,
    inactive_opacity = 1.0,
    shadow = {
      enabled = true,
      range = 4,
      render_power = 3,
      color = 0xee1a1a1a,
    },
    blur = {
      enabled = true,
      size = 3,
      passes = 1,
      vibrancy = 0.17,
    },
  },
  animations = { enabled = true },
  dwindle = { preserve_split = true },
  master = { new_status = "master" },
})

hl.curve("easeOutQuint", { type = "bezier", points = { { 0.23, 1 }, { 0.32, 1 } } })
hl.curve("linear", { type = "bezier", points = { { 0, 0 }, { 1, 1 } } })
hl.curve("almostLinear", { type = "bezier", points = { { 0.5, 0.5 }, { 0.75, 1 } } })
hl.curve("easy", { type = "spring", mass = 1, stiffness = 238.1191, damping = 24.21279333 })

hl.animation({ leaf = "global", enabled = true, speed = 10, bezier = "default" })
hl.animation({ leaf = "border", enabled = true, speed = 5.39, bezier = "easeOutQuint" })
hl.animation({ leaf = "windows", enabled = true, speed = 4.79, spring = "easy" })
hl.animation({ leaf = "windowsIn", enabled = true, speed = 4.1, spring = "easy", style = "popin 87%" })
hl.animation({ leaf = "windowsOut", enabled = true, speed = 1.49, bezier = "linear", style = "popin 87%" })
hl.animation({ leaf = "fadeIn", enabled = true, speed = 1.73, bezier = "almostLinear" })
hl.animation({ leaf = "workspaces", enabled = true, speed = 1.94, bezier = "almostLinear", style = "fade" })
`,
    },
  },
  {
    name: 'Multi-file session',
    appearance: splitLook,
    source: {
      format: 'lua',
      name: 'hyprland.lua',
      text: 'require("appearance")\nrequire("keybinds")\n',
      modules: [
        { name: 'appearance.lua', text: appearanceLua(splitLook) + '\n' },
        { name: 'keybinds.lua', text: 'hl.bind("SUPER + Tab", hl.dsp.focus({ workspace = "e+1" }))\n' },
      ],
      companions: [
        { name: 'hyprlock.conf', text: lockConfig.replace('font_size = 64', 'font_size = 82') },
        { name: 'hyprpaper.conf', text: paperConfig.replace('fit_mode = cover', 'fit_mode = contain') },
      ],
    },
    workspaceRules: [{ selector: '1', layout: 'master' }, { selector: '2', layout: 'dwindle' }],
    greeter: { toml: '[display]\ngreeting = "Welcome to the preview"\nshow_time = true\n', command: '' },
  },
];
