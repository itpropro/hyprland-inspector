import type { ConfigSource } from './config';
import type { WallpaperFitMode } from './wallpaper';

export const previewWallpaper = '/home/user/.inspector/wallpaper.jpg';

export const paperConfig = `splash = false
wallpaper {
  monitor =
  path = ${previewWallpaper}
  fit_mode = cover
}
`;

export const lockConfig = `general {
  hide_cursor = true
  disable_screencopy = true
}
auth {
  pam:enabled = false
  fingerprint:enabled = true
}
background {
  monitor =
  path = ${previewWallpaper}
  blur_passes = 2
  blur_size = 6
  brightness = 0.55
}
label {
  monitor =
  text = $TIME
  font_size = 64
  position = 0, 0
  halign = center
  valign = center
}
`;

export function companionFile(source: ConfigSource | undefined, app: 'hyprlock' | 'hyprpaper') {
  return source?.companions?.find(({ name }) => name.toLowerCase() === `${app}.conf`)
    ?? source?.companions?.find(({ name }) => name.toLowerCase().startsWith(`${app}-`));
}

export function parsePaperFitMode(text: string): WallpaperFitMode | undefined {
  const wallpaper = /^\s*wallpaper\s*\{([^{}]*)\}/m.exec(text)?.[1] ?? '';
  const mode = /^[ \t]*fit_mode[ \t]*=[ \t]*(cover|contain|tile|fill)[ \t]*(?:#.*)?$/m.exec(wallpaper)?.[1];
  return mode as WallpaperFitMode | undefined;
}

export function safePaperConfig(text: string, wallpaperPath = previewWallpaper, fitModeOverride?: WallpaperFitMode) {
  const mode = fitModeOverride ?? parsePaperFitMode(text) ?? 'cover';
  const splash = /^[ \t]*splash[ \t]*=[ \t]*true[ \t]*(?:#.*)?$/m.test(text);
  return paperConfig
    .replace(`path = ${previewWallpaper}`, `path = ${wallpaperPath}`)
    .replace('fit_mode = cover', 'fit_mode = ' + mode)
    .replace('splash = false', 'splash = ' + splash);
}
