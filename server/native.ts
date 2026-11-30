import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { serverBinary } from 'wland';
import { appearanceLua, record, type Appearance } from '../src/appearance';
import type { HardwareAction, HardwareBindings } from '../src/hardware';
import type { ConfigSource } from '../src/config';
import type { NativeLaunchMode, NativeOutput } from '../src/native-settings';
import type { PreviewMessage } from '../src/preview-events';
import { hyprctl, instances } from './current';
import { createHardware, hardwareLua } from './hardware';
import { prepareGreeter, type GreeterSource } from './greeter-config';
import { safeLockStyle, stageSource, watchSource } from './preview-source';

type Child = ReturnType<typeof Bun.spawn>;
const dist = join(import.meta.dir, '../dist');
const wallpaper = join(dist, 'wallpaper.jpg');
const terminus = '/nix/store/i30njgl347z777hqpl9v0k5wyvpnfgpv-terminus-font-4.49.1/share/fonts/terminus';

function greeterFontSize({ width, height }: NativeOutput) {
  const target = 16 * Math.max(1, Math.min(width / 1920, height / 1080));
  return [18, 20, 22, 24, 28, 32].reduce((size, candidate) =>
    Math.abs(candidate - target) < Math.abs(size - target) ? candidate : size, 16);
}

function previewFontconfig(runtime: string) {
  return `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <dir>${terminus}</dir>
  <cachedir>${join(runtime, 'font-cache')}</cachedir>
  <selectfont>
    <acceptfont><glob>${terminus}/*.otb</glob></acceptfont>
    <rejectfont><glob>${terminus}/*.pcf.gz</glob></rejectfont>
  </selectfont>
</fontconfig>
`;
}

const greeterTerminalConfig = `
[main]
dpi-aware=yes
pad=0x0

[colors-dark]
foreground=aaaaaa
background=000000
regular0=000000
regular1=aa0000
regular2=00aa00
regular3=aa5500
regular4=0000aa
regular5=aa00aa
regular6=00aaaa
regular7=aaaaaa
bright0=555555
bright1=ff5555
bright2=55ff55
bright3=ffff55
bright4=5555ff
bright5=ff55ff
bright6=55ffff
bright7=ffffff
`;

const paperConfig = `
splash = false
wallpaper {
  monitor =
  path = ${wallpaper}
  fit_mode = cover
}
`;

const lockConfig = `
general {
  hide_cursor = true
}
auth {
  pam:enabled = false
  fingerprint:enabled = true
}
background {
  monitor =
  path = ${wallpaper}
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

const baseConfig = `
hl.config({
  misc = { disable_hyprland_logo = true, disable_splash_rendering = true, force_default_wallpaper = 0 },
  xwayland = { enabled = false },
  ecosystem = { no_update_news = true, no_donation_nag = true },
  general = { layout = "dwindle" },
  input = { follow_mouse = 1 },
})
`;

function monitorLua({ width, height, scale }: NativeOutput) {
  return `hl.monitor({ output = "", mode = "${width}x${height}@60", position = "auto", scale = ${scale} })\n`;
}

async function confirmOutput(wanted: NativeOutput, env: NodeJS.ProcessEnv) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const monitors: unknown = JSON.parse(await hyprctl(['-j', 'monitors'], env));
    const output = Array.isArray(monitors) && monitors.length === 1 ? record(monitors[0]) : undefined;
    if (output?.width === wanted.width && output.height === wanted.height && output.scale === wanted.scale) return;
    await Bun.sleep(75);
  }
  throw new Error(`The nested output rejected ${wanted.width} × ${wanted.height} at ${wanted.scale}× scale.`);
}

async function stop(child: Child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill();
  const timeout = setTimeout(() => child.kill('SIGKILL'), 2000);
  try {
    await child.exited;
  } finally {
    clearTimeout(timeout);
  }
}

async function inLaunchGroup(pid: number, group: number) {
  const stat = await readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '');
  // The command name can contain spaces and parentheses.
  const [, , processGroup] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  return Number(processGroup) === group;
}

function killLaunchGroup(group: number) {
  try {
    process.kill(-group, 'SIGKILL');
  } catch (error) {
    if (record(error)?.code !== 'ESRCH') throw error;
  }
}

export async function createNative() {
  if (process.platform !== 'linux') throw new Error('The native preview requires Linux.');
  const hyprland = Bun.which('Hyprland');
  const foot = Bun.which('foot');
  const hyprpaper = Bun.which('hyprpaper');
  const hyprlock = Bun.which('hyprlock');
  if (!hyprland || !Bun.which('hyprctl') || !foot || !hyprpaper || !hyprlock) {
    throw new Error('Install Hyprland 0.55+, Foot, hyprpaper and hyprlock for the native preview.');
  }
  const watchdog = Bun.which('start-hyprland');
  const launchModes: NativeLaunchMode[] = watchdog ? ['start-hyprland', 'direct'] : ['direct'];
  const tuigreet = Bun.which('tuigreet');
  const cleanEnv = Bun.which('env');
  const desktopEntry = join(dirname(await realpath(hyprland)), '../share/wayland-sessions/hyprland.desktop');
  const hasTerminus = await Bun.file(join(terminus, 'ter-u16n.otb')).exists();
  const greeterAvailable = Boolean(tuigreet && cleanEnv && hasTerminus && await Bun.file(desktopEntry).exists());
  const nodes = await readdir('/dev/dri').catch(() => []);
  const firstNode = nodes.sort().find((name) => /^renderD\d+$/.test(name));
  const renderNode = process.env.INSPECTOR_DRM_NODE || (firstNode ? join('/dev/dri', firstNode) : '');
  if (!renderNode) throw new Error('The native preview needs a DRM render node.');

  // Hyprland's IPC path includes the full build hash. Keep the runtime path short.
  const runtime = await mkdtemp('/tmp/hpi-run.');
  const config = join(runtime, 'hyprland.lua');
  const paperPath = join(runtime, 'hyprpaper.conf');
  const lockPath = join(runtime, 'hyprlock.conf');
  const greeterSessions = join(runtime, 'greeter-sessions');
  const greeterTerminal = join(runtime, 'greeter-foot.ini');
  const previewFonts = join(runtime, 'fonts.conf');
  const parentDisplay = 'wland-parent';
  const env = {
    ...process.env,
    XDG_RUNTIME_DIR: runtime,
    XDG_CACHE_HOME: runtime,
    WAYLAND_DISPLAY: parentDisplay,
    HYPRLAND_NO_SD_VARS: '1',
    HYPRLAND_NO_SD_NOTIFY: '1',
    HYPRLAND_NO_CRASHREPORTER: '1',
    LIBSEAT_BACKEND: 'seatd',
    SEATD_SOCK: join(runtime, 'no-seatd'),
  };
  for (const key of ['HYPRLAND_INSTANCE_SIGNATURE', 'NOTIFY_SOCKET', 'DISPLAY'] as const) {
    Reflect.deleteProperty(env, key);
  }

  let relay: Child | undefined;
  let compositor: Child | undefined;
  let locker: Child | undefined;
  let greeter: { child: Child; dir: string; notify: (active: boolean) => void } | undefined;
  let childEnv: NodeJS.ProcessEnv | undefined;
  const apps = new Set<Child>();
  let terminalsOpened = 0;
  let relayLog = '';
  let compositorLog = '';
  const hardware = createHardware();
  let preview: {
    mode: NativeLaunchMode; appearance: Appearance; output: NativeOutput; source?: ConfigSource;
    overridden: boolean; onExit: () => void; publish: (message: PreviewMessage) => void;
  } | undefined;
  let sourceHome: string | undefined;
  let sourceWatcher: ReturnType<typeof watchSource> | undefined;

  async function closeGreeter() {
    const current = greeter;
    greeter = undefined;
    if (!current) return;
    try {
      await stop(current.child);
    } finally {
      current.notify(false);
      await rm(current.dir, { recursive: true, force: true });
    }
  }

  async function stopDesktop() {
    hardware.detach();
    sourceWatcher?.stop();
    sourceWatcher = undefined;
    const home = sourceHome;
    sourceHome = undefined;
    const desktop = compositor;
    compositor = undefined;
    locker = undefined;
    childEnv = undefined;
    terminalsOpened = 0;
    await Promise.all([
      closeGreeter(),
      ...[...apps].map(stop),
      ...(desktop ? [stop(desktop).finally(() => killLaunchGroup(desktop.pid))] : []),
    ]);
    if (home) await rm(home, { recursive: true, force: true });
  }

  function track<T extends Child>(child: T): T {
    apps.add(child);
    void child.exited.then(() => apps.delete(child));
    return child;
  }

  function launch(args: string[], envOverrides?: NodeJS.ProcessEnv): Child {
    if (!childEnv) throw new Error('Start the native preview first.');
    return track(Bun.spawn(args, { env: { ...childEnv, ...envOverrides }, stdout: 'ignore', stderr: 'inherit' }));
  }

  function capture(stream: ReadableStream<Uint8Array>, append: (chunk: string) => void) {
    const decoder = new TextDecoder();
    void (async () => {
      for await (const chunk of stream) append(decoder.decode(chunk, { stream: true }));
      append(decoder.decode());
    })().catch(console.error);
  }

  try {
    await Promise.all([writeFile(paperPath, paperConfig), writeFile(lockPath, lockConfig)]);
    if (hasTerminus) await writeFile(previewFonts, previewFontconfig(runtime));
    if (greeterAvailable) {
      await mkdir(greeterSessions);
      await Promise.all([
        copyFile(desktopEntry, join(greeterSessions, 'hyprland.desktop')),
        writeFile(greeterTerminal, greeterTerminalConfig),
      ]);
    }
    const process = Bun.spawn([
      serverBinary(), '--host', '127.0.0.1', '--port', '0', '--web-root', dist,
      '--display', parentDisplay, '--xwayland', 'off', '--dmabuf', `readback:${renderNode}`,
    ], { env, stderr: 'pipe', stdout: 'ignore' });
    relay = process;
    capture(process.stderr, (chunk) => { relayLog = (relayLog + chunk).slice(-4000); });
    let port = 0;
    for (let attempt = 0; attempt < 50 && process.exitCode === null && process.signalCode === null; attempt++) {
      const match = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(relayLog);
      if (match && relayLog.includes('wayland socket:')) {
        port = Number(match[1]);
        break;
      }
      await Bun.sleep(50);
    }
    if (!port || !relayLog.includes('dmabuf: readback')) {
      console.error(relayLog);
      throw new Error(`wland could not enable GPU readback on ${renderNode}.`);
    }

    const launchDesktop = async (settings: NonNullable<typeof preview>) => {
      const { mode, appearance, output, source, overridden, onExit, publish } = settings;
      await stopDesktop();
      const staged = source && await stageSource(runtime, source);
      sourceHome = staged?.home;
      const lock = safeLockStyle(lockConfig, source);
      await writeFile(lockPath, lock.config);
      const launchEnv = staged ? {
        ...env,
        HOME: staged.home,
        XDG_CONFIG_HOME: staged.configHome,
        XDG_CONFIG_DIRS: staged.configHome,
        XDG_DATA_HOME: join(staged.home, '.local', 'share'),
        XDG_STATE_HOME: join(staged.home, '.local', 'state'),
        DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(runtime, 'no-session-bus')}`,
      } : env;
      const settingsLua = staged
        ? staged.script + (overridden ? appearanceLua(appearance) : '')
        : hardwareLua + appearanceLua(appearance);
      await writeFile(config, baseConfig + monitorLua(output) + settingsLua);
      compositorLog = '';
      const args = ['--config', config];
      let command = [hyprland, ...args];
      if (mode === 'start-hyprland') {
        if (!watchdog) throw new Error('start-hyprland is unavailable.');
        command = [watchdog, '--path', hyprland, '--', ...args];
      }
      const desktop = Bun.spawn(command, { env: launchEnv, cwd: staged?.home, detached: true, stdout: 'pipe', stderr: 'pipe' });
      compositor = desktop;
      const append = (chunk: string) => { compositorLog = (compositorLog + chunk).slice(-6000); };
      capture(desktop.stdout, append);
      capture(desktop.stderr, append);

      for (let attempt = 0; attempt < 65 && desktop.exitCode === null && desktop.signalCode === null; attempt++) {
        const candidates = await instances(env).catch(() => []);
        const matches = await Promise.all(candidates.map(({ pid }) => inLaunchGroup(pid, desktop.pid)));
        const current = candidates.find((_, index) => matches[index]);
        if (current) {
          childEnv = { ...launchEnv, WAYLAND_DISPLAY: current.wl_socket, HYPRLAND_INSTANCE_SIGNATURE: current.instance };
          try {
            if (staged) {
              sourceWatcher = watchSource(staged.log, hardware, childEnv, publish);
              for (const { detail, location } of lock.skipped) sourceWatcher.note('skipped', detail, location);
              const errors: unknown = JSON.parse(await hyprctl(['-j', 'configerrors'], childEnv));
              if (Array.isArray(errors)) {
                for (const error of errors) if (typeof error === 'string') sourceWatcher.note('error', error);
              }
            } else {
              const errors = await hyprctl(['configerrors'], childEnv);
              if (errors) throw new Error(errors);
            }
            await confirmOutput(output, childEnv);
            await hardware.attach(join(runtime, 'hypr', current.instance, '.socket2.sock'), () => {
              if (compositor === desktop) onExit();
            });
            await sourceWatcher?.start();
            launch([hyprpaper, '--config', paperPath]);
            return;
          } catch (error) {
            const log = await Bun.file(join(runtime, 'hypr', current.instance, 'hyprland.log')).text().catch(() => '');
            console.error(log.slice(-3500));
            console.error(error);
            await stopDesktop();
            throw staged && error instanceof Error ? error : new Error('Hyprland did not accept the preview config. Check the server log.');
          }
        }
        await Bun.sleep(100);
      }
      await stopDesktop();
      console.error(compositorLog, relayLog.slice(-1000));
      throw new Error('Hyprland could not start inside wland. Check the server log for graphics or config errors.');
    };

    return {
      port,
      launchModes,
      greeterAvailable,
      async checkGreeter(source: GreeterSource) {
        if (!tuigreet || !greeterAvailable) throw new Error('The greeter preview is unavailable.');
        const dir = await mkdtemp(join(runtime, 'greeter-'));
        try {
          await prepareGreeter(tuigreet, dir, greeterSessions, source);
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      },
      async openGreeter(source: GreeterSource, notify: (active: boolean) => void) {
        if (!tuigreet || !cleanEnv || !greeterAvailable) throw new Error('The greeter preview is unavailable.');
        if (!childEnv || !preview) throw new Error('Start the native preview first.');
        if (locker) throw new Error('Unlock the preview before opening the greeter.');
        const dir = await mkdtemp(join(runtime, 'greeter-'));
        try {
          const args = await prepareGreeter(tuigreet, dir, greeterSessions, source);
          await closeGreeter();
          const child = Bun.spawn([
            foot, '--fullscreen', '--title=Greeter preview', '--app-id=inspector-greeter',
            `--font=Terminus:pixelsize=${greeterFontSize(preview.output)}`,
            `--config=${greeterTerminal}`, `--working-directory=${dir}`, '--term=xterm-256color',
            '--', cleanEnv, '-i', 'TERM=xterm-256color', 'COLORTERM=truecolor', tuigreet, ...args,
          ], { env: { ...childEnv, FONTCONFIG_FILE: previewFonts }, stdout: 'ignore', stderr: 'inherit' });
          const current = { child, dir, notify };
          greeter = current;
          notify(true);
          void child.exited.then(async () => {
            if (greeter !== current) return;
            greeter = undefined;
            notify(false);
            await rm(dir, { recursive: true, force: true });
          }).catch(console.error);
        } catch (error) {
          await rm(dir, { recursive: true, force: true });
          throw error;
        }
      },
      closeGreeter,
      async start(
        mode: NativeLaunchMode, appearance: Appearance, output: NativeOutput, bindings: HardwareBindings,
        notifyHardware: Parameters<typeof hardware.reset>[1], onExit: () => void,
        source: ConfigSource | undefined, publish: (message: PreviewMessage) => void,
      ) {
        const overridden = Boolean(source && preview?.overridden && JSON.stringify(source) === JSON.stringify(preview.source));
        const settings = { mode, appearance, output, onExit, publish, source, overridden };
        preview = undefined;
        hardware.reset(bindings, notifyHardware);
        try {
          await launchDesktop(settings);
        } catch (error) {
          await stopDesktop();
          throw error;
        }
        preview = settings;
      },
      async apply(appearance: Appearance, bindings: HardwareBindings) {
        if (!childEnv || !preview) throw new Error('Start the native preview first.');
        const reply = await hyprctl(['eval', appearanceLua(appearance)], childEnv);
        if (reply !== 'ok') throw new Error('Hyprland rejected the appearance settings.');
        preview.appearance = appearance;
        preview.overridden = true;
        hardware.setBindings(bindings);
      },
      async resize(output: NativeOutput) {
        if (!preview) throw new Error('Start the native preview first.');
        if (locker) throw new Error('Unlock the preview before resizing.');
        if (childEnv) {
          try {
            const reply = await hyprctl(['eval', monitorLua(output)], childEnv);
            if (reply !== 'ok') throw new Error('Hyprland rejected the monitor rule.');
            await confirmOutput(output, childEnv);
            preview.output = output;
            return;
          } catch {
            // A fresh compositor starts at the size already advertised by wland.
          }
        }
        await launchDesktop({ ...preview, output });
        preview.output = output;
      },
      adjustHardware(action: HardwareAction) {
        if (!childEnv || !preview) throw new Error('Start the native preview first.');
        hardware.apply(action);
      },
      async lock() {
        if (!childEnv) throw new Error('Start the native preview first.');
        if (locker) throw new Error('A lock preview is already running.');
        if (greeter) throw new Error('Close the greeter before locking the preview.');

        // hyprlock requires an auth backend. The preview enables the fingerprint
        // backend with a private, unavailable bus so neither host backend runs.
        const child = track(Bun.spawn([hyprlock, '--config', lockPath], {
          env: { ...childEnv, DBUS_SYSTEM_BUS_ADDRESS: `unix:path=${join(runtime, 'no-system-bus')}` },
          stdout: 'pipe',
          stderr: 'inherit',
        }));
        locker = child;
        void child.exited.then(() => { if (locker === child) locker = undefined; });
        let log = '';
        capture(child.stdout, (chunk) => { log = (log + chunk).slice(-4000); });
        for (let attempt = 0; attempt < 80 && locker === child; attempt++) {
          if (log.includes('onLockLocked called')) return;
          await Bun.sleep(50);
        }
        console.error(log);
        throw new Error('hyprlock did not confirm the lock. Stop the native preview to reset it.');
      },
      async unlock() {
        const child = locker;
        if (!child) throw new Error('The lock preview stopped. Restart the native preview to reset it.');
        child.kill('SIGUSR1');
        const exitCode = await Promise.race([child.exited, Bun.sleep(3000).then(() => undefined)]);
        if (exitCode !== 0) throw new Error('hyprlock did not unlock. Stop the native preview to reset it.');
      },
      terminal() {
        const count = Math.max(0, apps.size - 1);
        if (count >= 6) throw new Error('Close a preview window before opening another.');
        launch([
          foot, '--config=/dev/null', `--title=Preview terminal ${++terminalsOpened}`,
          '--override=colors-dark.alpha=0.88',
          hasTerminus ? '--font=Terminus:pixelsize=16' : '--override=tweak.font-monospace-warn=no',
        ], hasTerminus ? { FONTCONFIG_FILE: previewFonts } : undefined);
      },
      async stopDesktop() {
        preview = undefined;
        hardware.reset({}, undefined);
        await stopDesktop();
      },
      async close() {
        await stopDesktop();
        await stop(process);
        await rm(runtime, { recursive: true, force: true });
      },
    };
  } catch (error) {
    if (relay) await stop(relay);
    await rm(runtime, { recursive: true, force: true });
    throw error;
  }
}
