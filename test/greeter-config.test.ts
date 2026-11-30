import { expect, test } from 'bun:test';
import { greeterSettings } from '../server/greeter-config';

test('merges quoted tuigreet options without retaining access to host files or output sizing', () => {
  const result = greeterSettings({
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

  expect(result).toEqual({
    config: {
      display: { greeting: 'Ready; set', issue: false, show_time: true },
      session: { command: 'start-hyprland -- --my-flag', sessions_dirs: [], xsessions_dirs: [] },
      background: { kind: 'doom' },
      remember: { username: true },
    },
    theme: 'greet=cyan;border=blue',
  });
});

test('rejects shell operators and options outside the greeter interface', () => {
  expect(() => greeterSettings({ toml: '', command: 'tuigreet --time && echo hello' })).toThrow('without shell operators');
  expect(() => greeterSettings({ toml: '', command: 'tuigreet --list-outputs' })).toThrow('Unsupported tuigreet option');
});
