import { expect, test } from 'bun:test';
import { inspectSource } from '../src/config';

test('translates supported device commands from a required Lua module', () => {
  const result = inspectSource({
    format: 'lua',
    name: 'hyprland.lua',
    text: 'require("config.keys")',
    modules: [
      {
        name: 'keys.lua',
        text: `
          local brightness = "brightnessctl -q set 12%-"
          hl.bind("XF86MonBrightnessDown", hl.dsp.exec_cmd(brightness), { repeating = true })
          hl.bind("XF86AudioRaiseVolume", hl.dsp.exec_cmd("wpctl set-volume -l 0.8 @DEFAULT_AUDIO_SINK@ 7%+"))
        `,
      },
      { name: 'unused.lua', text: 'hl.bind("XF86MonBrightnessDown", hl.dsp.exec_cmd("brightnessctl set 1%"))' },
    ],
  });

  expect(result.error).toBe('');
  expect(result.hardware).toEqual({
    XF86MonBrightnessDown: { kind: 'adjust-brightness', value: -12 },
    XF86AudioRaiseVolume: { kind: 'adjust-volume', value: 7, limit: 80 },
  });
});

test('handles Hyprlang hardware bind flags and rejects a chained command', () => {
  const result = inspectSource({
    format: 'conf',
    text: `
      bindel = , XF86MonBrightnessUp, exec, brightnessctl s +8%
      bindl = , XF86AudioMicMute, exec, wpctl set-mute @DEFAULT_AUDIO_SOURCE@ toggle
      bindl = , XF86AudioMute, exec, wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle && notify-send changed
      binde = SUPER, XF86AudioRaiseVolume, exec, wpctl set-volume @DEFAULT_AUDIO_SINK@ 5%+
    `,
  });

  expect(result.hardware).toEqual({
    XF86MonBrightnessUp: { kind: 'adjust-brightness', value: 8 },
    XF86AudioMicMute: { kind: 'mic-mute', value: 'toggle' },
    XF86AudioMute: null,
  });
});
