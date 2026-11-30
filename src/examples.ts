import { appearanceLua, sample } from './appearance';
import { lockConfig, paperConfig } from './companion-config';
import type { Snapshot } from './share';

const compact = { ...sample, rounding: 4, innerGap: 4, outerGap: 8, activeBorder: '#ffca92', blur: false };
const split = { ...sample, rounding: 16, activeBorder: '#85bcff', innerGap: 12 };

export const examples: ReadonlyArray<Omit<Snapshot, 'version'> & { name: string }> = [
  {
    name: 'Compact desktop', appearance: compact,
    source: { format: 'lua', name: 'hyprland.lua', text: appearanceLua(compact) + '\n' },
  },
  {
    name: 'Multi-file session', appearance: split,
    source: {
      format: 'lua', name: 'hyprland.lua', text: 'require("appearance")\nrequire("keybinds")\n',
      modules: [
        { name: 'appearance.lua', text: appearanceLua(split) + '\n' },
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
