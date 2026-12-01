import { expect, test } from 'bun:test';
import { defaults } from '../src/appearance';
import { lockConfig, safePaperConfig } from '../src/companion-config';
import { safeLockStyle } from '../src/preview-source';
import { fromHash, makeLink, readSnapshot } from '../src/share';
import { effectiveFitMode, readSavedWallpaper, toSavedWallpaper } from '../src/wallpaper';

test('validates saved wallpaper configs and keeps local uploads session-only', () => {
  expect(readSavedWallpaper({ kind: 'solid', color: '#1A2B3C', fitMode: 'cover' })).toEqual({
    kind: 'solid', color: '#1a2b3c', fitMode: 'cover',
  });
  expect(readSavedWallpaper({ kind: 'url', url: 'https://example.org/bg.jpg', fitMode: 'contain' })).toEqual({
    kind: 'url', url: 'https://example.org/bg.jpg', fitMode: 'contain',
  });
  expect(readSavedWallpaper({ kind: 'url', url: 'http://example.org/bg.jpg', fitMode: 'cover' })).toBeUndefined();
  expect(readSavedWallpaper({ kind: 'url', url: 'javascript:alert(1)', fitMode: 'cover' })).toBeUndefined();
  expect(readSavedWallpaper({ kind: 'solid', color: 'red', fitMode: 'cover' })).toBeUndefined();
  expect(readSavedWallpaper({ kind: 'upload', name: 'local.png', fitMode: 'cover' })).toBeUndefined();

  expect(toSavedWallpaper({ kind: 'default', fitMode: 'cover' })).toBeUndefined();
  expect(toSavedWallpaper({ kind: 'default', fitMode: 'contain' })).toEqual({ kind: 'default', fitMode: 'contain' });
  expect(toSavedWallpaper({ kind: 'upload', name: 'local.png', fitMode: 'cover' })).toBeUndefined();
  expect(toSavedWallpaper({ kind: 'upload', name: 'local.png', fitMode: 'tile' })).toEqual({ kind: 'default', fitMode: 'tile' });
  expect(effectiveFitMode({ kind: 'solid', color: '#112233', fitMode: 'contain' })).toBe('fill');
});

test('applies custom wallpaper paths to both hyprpaper and hyprlock configs', () => {
  const customPath = '/home/user/.inspector/live/wallpaper-1.jpg';
  const paper = safePaperConfig('wallpaper {\n  fit_mode = contain\n}\nsplash = true\n', customPath);
  expect(paper).toContain(`path = ${customPath}`);
  expect(paper).toContain('fit_mode = contain');
  expect(paper).toContain('splash = true');

  const overridden = safePaperConfig('wallpaper {\n  fit_mode = contain\n}\n', customPath, 'fill');
  expect(overridden).toContain('fit_mode = fill');

  const lock = safeLockStyle(lockConfig, {
    format: 'conf',
    text: '',
    companions: [{ name: 'hyprlock.conf', text: 'background {\n  blur_passes = 3\n  brightness = 0.7\n}\n' }],
  }, customPath);
  expect(lock.config).toContain(`path = ${customPath}`);
  expect(lock.config).toContain('blur_passes = 3');
  expect(lock.config).toContain('brightness = 0.7');
});

test('share links and snapshots round-trip wallpaper settings', async () => {
  const link = await makeLink('https://example.org/', {
    version: 1,
    appearance: defaults,
    wallpaper: { kind: 'solid', color: '#223344', fitMode: 'cover' },
  });
  const parsed = await fromHash(new URL(link).hash);
  expect(parsed?.wallpaper).toEqual({ kind: 'solid', color: '#223344', fitMode: 'cover' });
  expect(() => readSnapshot(JSON.stringify({ version: 1, appearance: defaults, wallpaper: { kind: 'url', url: 'http://bad' } }))).toThrow();
});
