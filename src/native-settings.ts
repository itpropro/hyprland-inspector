import { record } from './appearance';

export type NativeLaunchMode = 'start-hyprland' | 'direct';

export function readNativeLaunchMode(raw: unknown): NativeLaunchMode | undefined {
  if (raw === 'start-hyprland' || raw === 'direct') return raw;
}

export const outputBounds = { minWidth: 320, maxWidth: 4095, minHeight: 240, maxHeight: 2880, maxPixels: 3840 * 2400 };
export const outputScales = [1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export interface NativeOutput { width: number; height: number; scale: number }
export const mobileNativeOutput: NativeOutput = { width: 960, height: 540, scale: 1 };

export function readNativeOutput(raw: unknown): NativeOutput | undefined {
  const { width, height, scale } = record(raw) ?? {};
  if (typeof width !== 'number' || typeof height !== 'number' || typeof scale !== 'number'
    || !outputScales.includes(scale)
    || width < outputBounds.minWidth || width > outputBounds.maxWidth
    || height < outputBounds.minHeight || height > outputBounds.maxHeight
    || width * height > outputBounds.maxPixels
    || !Number.isInteger(width) || !Number.isInteger(height)
    || !Number.isInteger(width / scale) || !Number.isInteger(height / scale)) return;
  return { width, height, scale };
}

export interface HardwareState {
  brightness: number;
  volume: number;
  muted: boolean;
  micMuted: boolean;
}

export type HardwareControl = keyof HardwareState;
export const initialHardware: HardwareState = { brightness: 100, volume: 50, muted: false, micMuted: false };

export function readHardwareUpdate(raw: unknown): { state: HardwareState; control: HardwareControl } | undefined {
  const { brightness, volume, muted, micMuted, control } = record(raw) ?? {};
  if (typeof brightness !== 'number' || typeof volume !== 'number' || typeof muted !== 'boolean'
    || typeof micMuted !== 'boolean' || (control !== 'brightness' && control !== 'volume'
      && control !== 'muted' && control !== 'micMuted')) return;
  return { state: { brightness, volume, muted, micMuted }, control };
}
