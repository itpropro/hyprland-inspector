import { expect, test } from 'bun:test';
import { lockConfig, previewWallpaper } from '../src/companion-config';
import { compileHyprlock, browserTimezone } from '../src/hyprlock-config';
import { safeLockStyle } from '../src/preview-source';

const gistHyprlock = `$font = Cascadia Code

background {
    monitor =
    path = screenshot
    blur_passes = 3
    contrast = 0.8916
    brightness = 0.8172
    vibrancy = 0.1696
    vibrancy_darkness = 0.0
}

general {
    fail_timeout = 1000
}

label {
    monitor =
    text = cmd[update:1000] date +"%A, %B %d"
    color = rgba(216, 222, 233, 0.70)
    font_size = 25
    font_family = $font
    position = 0, 350
    halign = center
    valign = center
}

label {
    monitor =
    text = cmd[update:1000] echo "<span>$(date +"%H:%M")</span>"
    color = rgba(216, 222, 233, 0.70)
    font_size = 120
    font_family = $font
    position = 0, 250
    halign = center
    valign = center
}

label {
    monitor =
    text =  
    color = rgba(255, 255, 255, 0.65)
    font_size = 120
    position = 0, 30
    halign = center
    valign = center
}

label {
    monitor =
    text = >> Hello, $USER
    color = rgba(255, 255, 255, 0.65)
    font_size = 18
    font_family = $font
    position = 0, -110
    halign = center
    valign = center
}

input-field {
    monitor =
    size = 300, 60
    outline_thickness = 2
    dots_size = 0.2
    dots_spacing = 0.2
    dots_center = true
    outer_color = rgba(0, 0, 0, 0)
    inner_color = rgba(255, 255, 255, 0.1)
    font_color = rgb(200, 200, 200)
    fade_on_empty = false
    font_family = $font
    placeholder_text = <i><span foreground="##ffffff99">Enter password</span></i>
    fail_text = <i><span foreground="##ff8888">$PAMFAIL</span></i>
    hide_input = false
    position = 0, -190
    halign = center
    valign = center
}

label {
    monitor =
    text = $PAMPROMPT
    color = rgba(255, 255, 255, 0.85)
    font_size = 16
    font_family = $font
    position = 0, -245
    halign = center
    valign = center
}
`;

test('compiles full hyprlock config preserving background, labels, input-field, variables, and safe date commands', () => {
  const fixedDate = new Date(2026, 11, 1, 14, 30, 0); // Tuesday, December 01, 2026
  const compiled = compileHyprlock(gistHyprlock, {
    wallpaperPath: '/home/user/.inspector/live/wallpaper-1.jpg',
    now: fixedDate,
  });

  expect(compiled.skipped).toEqual([]);
  expect(compiled.needsExtendedFonts).toBe(true);
  expect(compiled.config).not.toContain('cmd[');
  expect(compiled.config).not.toContain('rm -rf');
  expect(compiled.config).not.toContain('path = screenshot');
  expect(compiled.config).not.toContain('$font');

  expect(compiled.config).toContain('disable_screencopy = true');
  expect(compiled.config).toContain('fail_timeout = 1000');
  expect(compiled.config).toContain('pam:enabled = false');
  expect(compiled.config).toContain('fingerprint:enabled = true');

  expect(compiled.config).toContain('path = /home/user/.inspector/live/wallpaper-1.jpg');
  expect(compiled.config).toContain('blur_passes = 3');
  expect(compiled.config).toContain('contrast = 0.8916');
  expect(compiled.config).toContain('brightness = 0.8172');
  expect(compiled.config).toContain('vibrancy = 0.1696');
  expect(compiled.config).toContain('vibrancy_darkness = 0.0');

  expect(compiled.config).toContain('text = Tuesday, December 01');
  expect(compiled.config).toContain('text = <span>$TIME</span>');
  expect(compiled.config).toContain('text = ');
  expect(compiled.config).toContain('text = >> Hello, $USER');
  expect(compiled.config).toContain('text = Password:');
  expect(compiled.config).toContain('font_family = Cascadia Code');

  expect(compiled.config).toContain('input-field {');
  expect(compiled.config).toContain('size = 300, 60');
  expect(compiled.config).toContain('dots_size = 0.2');
  expect(compiled.config).toContain('fade_on_empty = false');
  expect(compiled.config).toContain('placeholder_text = <i><span foreground="##ffffff99">Enter password</span></i>');
  expect(compiled.config).toContain('fail_text = <i><span foreground="##ff8888">$PAMFAIL</span></i>');
  expect(compiled.config).toContain('position = 0, -190');
});

test('blocks arbitrary shell execution, local image paths, monitor pinning, and auth overrides', () => {
  const malicious = `
source = /etc/passwd
general {
  disable_screencopy = false
}
auth {
  pam:enabled = true
  pam:module = custom
}
background {
  monitor = DP-1
  path = /etc/shadow
  blur_passes = 99
  blur_size = 200
  reload_cmd = touch /tmp/pwn
}
image {
  monitor = DP-1
  path = ~/.face
  size = 120
}
label {
  monitor = DP-1
  text = cmd[update:1000] cat /etc/passwd
}
label {
  text = cmd[update:1000] echo "$(date +%H:%M)" ; rm -rf /
}
label {
  text = cmd[update:1000] echo "$(rm -rf /)"
}
label {
  text = cmd[update:1000] date +%H:%M | sh
}
label {
  monitor = DP-1
  text = Safe label # trailing comment
  onclick = sh -c evil
}
`;
  const compiled = compileHyprlock(malicious, { file: 'hyprlock.conf' });
  expect(compiled.config).not.toContain('DP-1');
  expect(compiled.config).not.toContain('/etc/passwd');
  expect(compiled.config).not.toContain('/etc/shadow');
  expect(compiled.config).not.toContain('cmd[');
  expect(compiled.config).not.toContain('rm -rf');
  expect(compiled.config).not.toContain('reload_cmd');
  expect(compiled.config).not.toContain('onclick');
  expect(compiled.config).not.toContain('image {');
  expect(compiled.config).not.toContain('trailing comment');
  expect(compiled.config).toContain('disable_screencopy = true');
  expect(compiled.config).toContain('pam:enabled = false');
  expect(compiled.config).toContain(`path = ${previewWallpaper}`);
  expect(compiled.config).toContain('blur_passes = 8');
  expect(compiled.config).toContain('blur_size = 32');
  expect(compiled.config).toContain('text = Safe label');
  expect(compiled.skipped.length).toBeGreaterThanOrEqual(5);
});

test('supports solid backgrounds, shapes, single-line blocks, local sourced companions, and variable prefixes', () => {
  const compiled = safeLockStyle(lockConfig, {
    format: 'conf',
    text: '',
    companions: [
      { name: 'colors.conf', text: '$base = 1e1e2e\n$accent = cba6f7\n' },
      {
        name: 'hyprlock.conf',
        text: `
source = ./colors.conf
background {
  color = rgba($baseff)
}
shape {
  size = 360, 420
  color = rgba($basecc)
  border_color = rgb($accent)
  rounding = 16
}
label { text = Hi $USER }
`,
      },
    ],
  });

  expect(compiled.skipped).toEqual([]);
  expect(compiled.config).toContain('path =\n');
  expect(compiled.config).toContain('color = rgba(1e1e2eff)');
  expect(compiled.config).toContain('shape {');
  expect(compiled.config).toContain('color = rgba(1e1e2ecc)');
  expect(compiled.config).toContain('border_color = rgb(cba6f7)');
  expect(compiled.config).toContain('text = Hi $USER');
});

test('resolves IANA timezone names with Etc/GMT fallback for Hyprlock std::chrono::current_zone', () => {
  const fakeDate = (offsetMinutes: number) => ({ getTimezoneOffset: () => offsetMinutes }) as Date;
  expect(browserTimezone(fakeDate(-60), 'Europe/Berlin')).toBe('Europe/Berlin');
  expect(browserTimezone(fakeDate(0), '')).toBe('UTC');
  expect(browserTimezone(fakeDate(-60), '')).toBe('Etc/GMT-1');
  expect(browserTimezone(fakeDate(240), '')).toBe('Etc/GMT+4');
  expect(browserTimezone(fakeDate(-330), '')).toBe('UTC');
});
