import { expect, test } from 'bun:test';
import { compileGreeterSettings } from '../src/browser-greeter';

test('merges quoted tuigreet options without retaining access to host files or output sizing', () => {
  const result = compileGreeterSettings({
    toml: `
      [general]
      debug = true
      log_file = "/host/log"
      [display]
      greeting = "Old greeting"
      issue = true
      [session]
      sessions_dirs = ["/host/sessions"]
      xsessions_dirs = ["/host/xsessions"]
      [background]
      kind = "doom"
      [terminal]
      cols = 80
      rows = 25
      [[outputs]]
      connector = "DP-1"
    `,
    command: `/bin/tuigreet --greeting="Ready; set" --time --remember -c 'start-hyprland -- --my-flag' -d /host/debug --sessions /host/custom -x /host/custom --theme 'greet=cyan;border=blue'`,
  });

  expect(result.config).toEqual({
    display: { greeting: 'Ready; set', issue: false, show_time: true },
    session: { command: 'start-hyprland -- --my-flag', sessions_dirs: [], xsessions_dirs: [] },
    background: { kind: 'doom' },
    remember: { username: true },
  });
  expect(result.theme).toBe('greet=cyan;border=blue');
  expect(result.toml).toContain('greeting = "Ready; set"');
});

test('reports TOML syntax line numbers and rejects shell operators or unknown options', () => {
  expect(() => compileGreeterSettings({ toml: '[display]\ngreeting = "unclosed', command: '' })).toThrow('Line 2:');
  expect(() => compileGreeterSettings({ toml: '', command: 'tuigreet --time && echo hello' })).toThrow('without shell operators');
  expect(() => compileGreeterSettings({ toml: '', command: 'tuigreet --list-outputs' })).toThrow('Unsupported tuigreet option');
});
