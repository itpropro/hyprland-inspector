export const hardwareKeys = [
  'XF86MonBrightnessUp', 'XF86MonBrightnessDown',
  'XF86AudioRaiseVolume', 'XF86AudioLowerVolume', 'XF86AudioMute', 'XF86AudioMicMute',
] as const;

export type HardwareKey = typeof hardwareKeys[number];
export type HardwareAction =
  | { kind: 'set-brightness' | 'adjust-brightness' | 'set-volume' | 'adjust-volume'; value: number; limit?: number }
  | { kind: 'mute' | 'mic-mute'; value: 'toggle' | boolean };
export type HardwareBindings = Partial<Record<HardwareKey, HardwareAction | null>>;

export function readHardwareKey(raw: unknown): HardwareKey | undefined {
  if (typeof raw !== 'string') return;
  const key = raw.trim().toLowerCase();
  return hardwareKeys.find((name) => name.toLowerCase() === key);
}

const brightnessCommand = /^brightnessctl(?:[ \t]+(?:-q|--quiet|-m|--machine-readable|-c[ \t]+backlight|--class=backlight))*[ \t]+(?:s|set)[ \t]+(?<amount>[^\s]+)$/;
const volumeCommand = /^wpctl[ \t]+set-volume(?:[ \t]+(?:-l|--limit)[ \t]+(?<leadingLimit>[^\s]+))?[ \t]+@DEFAULT_(?:AUDIO_)?SINK@[ \t]+(?<amount>[^\s]+)(?:[ \t]+(?:-l|--limit)[ \t]+(?<trailingLimit>[^\s]+))?$/;
const muteCommand = /^wpctl[ \t]+set-mute[ \t]+@DEFAULT_(?:AUDIO_)?(?<device>SINK|SOURCE)@[ \t]+(?<value>toggle|[01])$/;
const amountPattern = /^(?<prefix>[+-])?(?<amount>\d+(?:\.\d+)?|\.\d+)(?<percent>%)?(?<suffix>[+-])?$/;
const decimalPattern = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

// Interpret the supported arguments as device changes. The command never goes to a shell.
export function parseHardwareCommand(raw: unknown): HardwareAction | null {
  if (typeof raw !== 'string') return null;
  const command = raw.trim();
  const mute = muteCommand.exec(command)?.groups;
  if (mute) return { kind: mute.device === 'SINK' ? 'mute' : 'mic-mute', value: mute.value === 'toggle' ? 'toggle' : mute.value === '1' };

  const brightness = brightnessCommand.exec(command)?.groups;
  const volume = volumeCommand.exec(command)?.groups;
  const amount = amountPattern.exec(brightness?.amount ?? volume?.amount ?? '')?.groups;
  if (!amount || (amount.prefix && amount.suffix) || (brightness && !amount.percent) || (volume && amount.prefix)) return null;
  const magnitude = Number(amount.amount) * (amount.percent ? 1 : 100);
  if (!Number.isFinite(magnitude)) return null;
  const sign = amount.prefix ?? amount.suffix;
  const value = Math.min(magnitude, 100) * (sign === '-' ? -1 : 1);
  if (brightness) return { kind: sign ? 'adjust-brightness' : 'set-brightness', value };

  const rawLimit = volume?.leadingLimit ?? volume?.trailingLimit;
  if (rawLimit === undefined) return { kind: sign ? 'adjust-volume' : 'set-volume', value };
  if ((volume?.leadingLimit && volume.trailingLimit) || !decimalPattern.test(rawLimit)) return null;
  const limit = Number(rawLimit) * 100;
  if (!Number.isFinite(limit)) return null;
  return { kind: sign ? 'adjust-volume' : 'set-volume', value, limit: Math.min(limit, 100) };
}
