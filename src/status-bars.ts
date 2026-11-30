export interface StatusBar {
  label: string;
  executable: string;
  args: string[];
  files: Record<string, string>;
  ready: string;
  env?: Record<string, string>;
}

export const statusBars = {
  waybar: {
    label: 'Waybar',
    executable: 'waybar',
    args: ['--config', 'config.jsonc', '--style', 'style.css'],
    ready: 'Bar configured',
    env: { GDK_BACKEND: 'wayland', GSETTINGS_BACKEND: 'memory', NO_AT_BRIDGE: '1' },
    files: {
      'config.jsonc': JSON.stringify({
        layer: 'top',
        position: 'top',
        height: 30,
        exclusive: true,
        'modules-left': ['hyprland/workspaces'],
        'modules-right': ['clock'],
        'hyprland/workspaces': { format: '{name}', 'persistent-workspaces': { '*': 3 } },
        clock: { format: '{:%H:%M}', interval: 60, tooltip: false },
      }, null, 2),
      'style.css': `* {
  font-family: Terminus, monospace;
  font-size: 14px;
  min-height: 0;
}
window#waybar { background: #141a22; color: #d5dde4; }
#workspaces button {
  color: #aab8c7;
  background: transparent;
  border: 0;
  border-radius: 0;
  margin: 0 2px;
  padding: 0 9px;
}
#workspaces button.active { background: #253942; color: #a6e8d5; }
#clock { padding: 0 12px; }
`,
    },
  },
} satisfies Record<string, StatusBar>;

export type StatusBarId = keyof typeof statusBars;
declare const GUEST_STATUS_BAR_ASSETS: Partial<Record<StatusBarId, string>>;

export const statusBarIds = Object.keys(statusBars) as StatusBarId[];

export function statusBarAsset(id: StatusBarId) {
  return GUEST_STATUS_BAR_ASSETS[id];
}

export function readStatusBar(value: unknown) {
  return statusBarIds.find(id => id === value && statusBarAsset(id));
}
