import { record } from './appearance';

export type WallpaperFitMode = 'cover' | 'contain' | 'tile' | 'fill';
export type WallpaperKind = 'default' | 'solid' | 'url' | 'upload';

export type WallpaperConfig =
  | { kind: 'default'; fitMode: WallpaperFitMode }
  | { kind: 'solid'; color: string; fitMode: WallpaperFitMode }
  | { kind: 'url'; url: string; fitMode: WallpaperFitMode }
  | { kind: 'upload'; name: string; fitMode: WallpaperFitMode };

/** Serializable subset stored in localStorage and share snapshots (uploads stay in-session). */
export type SavedWallpaper =
  | { kind: 'default'; fitMode: WallpaperFitMode }
  | { kind: 'solid'; color: string; fitMode: WallpaperFitMode }
  | { kind: 'url'; url: string; fitMode: WallpaperFitMode };

export const defaultWallpaper: WallpaperConfig = { kind: 'default', fitMode: 'cover' };
export const defaultSolidColor = '#141a22';
export const maxWallpaperBytes = 20 * 1024 * 1024;
export const maxWallpaperDimension = 2560;
export const wallpaperFitModes: readonly { value: WallpaperFitMode; label: string }[] = [
  { value: 'cover', label: 'Cover' },
  { value: 'contain', label: 'Contain' },
  { value: 'tile', label: 'Tile' },
  { value: 'fill', label: 'Fill' },
];

const hexColorPattern = /^#[\da-f]{6}$/i;

export function isWallpaperFitMode(value: unknown): value is WallpaperFitMode {
  return value === 'cover' || value === 'contain' || value === 'tile' || value === 'fill';
}

export function normalizeWallpaperColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const trimmed = value.trim();
  return hexColorPattern.test(trimmed) ? trimmed.toLowerCase() : undefined;
}

export function normalizeWallpaperUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

export function readSavedWallpaper(value: unknown): SavedWallpaper | undefined {
  const input = record(value);
  if (!input) return;
  const fitMode = input.fitMode === undefined ? 'cover' : input.fitMode;
  if (!isWallpaperFitMode(fitMode)) return;
  if (input.kind === 'default') return { kind: 'default', fitMode };
  if (input.kind === 'solid') {
    const color = normalizeWallpaperColor(input.color);
    if (!color) return;
    return { kind: 'solid', color, fitMode };
  }
  if (input.kind === 'url') {
    const url = normalizeWallpaperUrl(input.url);
    if (!url) return;
    return { kind: 'url', url, fitMode };
  }
}

export function toSavedWallpaper(config: WallpaperConfig): SavedWallpaper | undefined {
  if (config.kind === 'default') return config.fitMode === 'cover' ? undefined : { kind: 'default', fitMode: config.fitMode };
  if (config.kind === 'upload') return config.fitMode === 'cover' ? undefined : { kind: 'default', fitMode: config.fitMode };
  return { ...config };
}

export function effectiveFitMode(config: WallpaperConfig): WallpaperFitMode {
  return config.kind === 'solid' ? 'fill' : config.fitMode;
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.92): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob) {
        reject(new Error('Could not encode the wallpaper image.'));
        return;
      }
      void blob.arrayBuffer().then(buffer => resolve(new Uint8Array(buffer)), reject);
    }, 'image/jpeg', quality);
  });
}

export async function renderSolidWallpaper(rawColor: string): Promise<Uint8Array> {
  const color = normalizeWallpaperColor(rawColor);
  if (!color) throw new Error('Enter a valid hex color.');
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not create a canvas for the solid wallpaper.');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvasToJpegBytes(canvas, 0.95);
}

async function decodeImageBlob(blob: Blob): Promise<CanvasImageSource & { width: number; height: number; close?: () => void }> {
  if (typeof createImageBitmap === 'function' && blob.type !== 'image/svg+xml') {
    try {
      return await createImageBitmap(blob);
    } catch {
      // Fall back to HTMLImageElement for formats createImageBitmap cannot decode directly.
    }
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('The selected file is not a supported image.'));
      element.src = objectUrl;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) throw new Error('The image has no dimensions.');
    return Object.assign(img, { width, height });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function encodeWallpaperBlob(blob: Blob): Promise<Uint8Array> {
  if (!blob.size) throw new Error('The image file is empty.');
  if (blob.size > maxWallpaperBytes) throw new Error('Wallpaper images can be up to 20 MiB.');
  const source = await decodeImageBlob(blob);
  try {
    const longest = Math.max(source.width, source.height);
    const scale = longest > maxWallpaperDimension ? maxWallpaperDimension / longest : 1;
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Could not process the wallpaper image.');
    ctx.fillStyle = defaultSolidColor;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    return await canvasToJpegBytes(canvas, 0.92);
  } finally {
    source.close?.();
  }
}

export async function loadUploadedWallpaper(file: File): Promise<{ bytes: Uint8Array; name: string }> {
  if (file.size > maxWallpaperBytes) throw new Error('Wallpaper images can be up to 20 MiB.');
  const bytes = await encodeWallpaperBlob(file);
  return { bytes, name: file.name || 'Custom image' };
}

export async function loadUrlWallpaper(rawUrl: string): Promise<{ bytes: Uint8Array; url: string }> {
  const url = normalizeWallpaperUrl(rawUrl);
  if (!url) throw new Error('Enter a valid HTTPS image URL.');
  let response: Response;
  try {
    response = await fetch(url, { mode: 'cors', signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new Error('Could not fetch that image URL (check HTTPS and CORS access), or upload the image file instead.');
  }
  if (!response.ok) throw new Error(`Image server returned HTTP ${response.status}.`);
  const length = Number(response.headers.get('content-length') || 0);
  if (length > maxWallpaperBytes) throw new Error('Wallpaper images can be up to 20 MiB.');
  const blob = await response.blob();
  const bytes = await encodeWallpaperBlob(blob);
  return { bytes, url };
}
