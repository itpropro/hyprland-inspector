import type { BootProgress, ExecOptions, KernelHandle, PtyEnd, SpawnOptions, Subprocess } from 'unkernel/web';
import { appearanceLua, record, type Appearance } from './appearance';
import { wireBindInput, type BindInputObserver } from './bind-keys';
import { prepareBrowserGreeter } from './browser-greeter';
import type { ConfigSource } from './config';
import type { GreeterSource } from './greeter-config';
import type { HardwareAction, HardwareBindings } from './hardware';
import type { HardwareControl, HardwareState, NativeLaunchMode, NativeOutput } from './native-settings';
import { stageBrowserSource, watchBrowserSource } from './browser-source';
import { createPreviewHardware, previewWorkspacesLua, safeLockStyle } from './preview-source';
import type { PreviewMessage } from './preview-events';
import { statusBarAsset, statusBars, type StatusBar, type StatusBarId } from './status-bars';
import type { WaybarPreview } from './waybar-config';
import { workspaceRulesLua, type WorkspaceRule } from './workspaces';
import { companionFile, lockConfig, previewWallpaper as wallpaper, safePaperConfig } from './companion-config';

declare const GUEST_IMAGE_VERSION: string;
declare const GUEST_BOOT_PACK: string;
declare const GUEST_KERNEL: string;

const runtime = '/home/user/.inspector';
const xdg = '/run/user/1000';
const configPath = runtime + '/hyprland.lua';
const workspaceRulesPath = runtime + '/workspaces.lua';
const fonts = runtime + '/fonts.conf';
const settings = { XDG_RUNTIME_DIR: xdg, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' };
const baseConfig = `
hl.config({
  misc = { disable_hyprland_logo = true, disable_hyprland_guiutils_check = true, disable_splash_rendering = true, force_default_wallpaper = 0 },
  xwayland = { enabled = false },
  ecosystem = { no_update_news = true, no_donation_nag = true },
  cursor = { no_hardware_cursors = 1 },
  general = { layout = "dwindle" },
  input = { follow_mouse = 1 },
})
`;
const asset = (path: string) => new URL(path, document.baseURI).href;
const guestImage = (name: string) => asset(`./guest/${GUEST_IMAGE_VERSION}/${name}${GUEST_BOOT_PACK ? '?boot=' + GUEST_BOOT_PACK : ''}`);
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function staticAsset(path: string) {
  const response = await fetch(asset(path));
  if (!response.ok) throw new Error(`Preview asset ${path} is unavailable.`);
  return response;
}

export function canStartNative() {
  if (!('Suspending' in WebAssembly) || !('promising' in WebAssembly)) return false;
  const gl = document.createElement('canvas').getContext('webgl2');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return Boolean(gl);
}

function consume(stream: ReadableStream<Uint8Array>, receive: (text: string) => void) {
  const decoder = new TextDecoder();
  void stream.pipeTo(new WritableStream({ write: chunk => receive(decoder.decode(chunk, { stream: true })) })).catch(() => {});
}

async function checked(vm: KernelHandle, file: string, args: string[], options?: ExecOptions) {
  const reply = await vm.exec(file, args, { signal: AbortSignal.timeout(30_000), ...options, encoding: 'utf8' });
  if (reply.exitCode !== 0) throw new Error(reply.stderr.trim() || reply.stdout.trim() || `${file} stopped in the browser guest.`);
  return reply.stdout;
}

async function stopProcess(process?: Subprocess, signal = 'SIGTERM', grace = 2500) {
  if (!process) return;
  process.kill(signal);
  const result = await Promise.race([process.ended, delay(grace)]);
  if (!result) await process.close();
  return result;
}

function compositorExit(result: PtyEnd) {
  if (result.type === 'exit') return `Hyprland exited with code ${result.code}.`;
  if (result.type === 'signal') return `Hyprland was stopped by signal ${result.signal}.`;
  return 'The browser lost its connection to Hyprland.';
}

export type BootStep = 'kernel' | 'linux' | 'desktop' | 'hyprland' | 'greeter';

type BootObserver = {
  stage(step: BootStep, detail: string): void;
  output(lines: string[]): void;
};

function reportKernelProgress(progress: BootProgress, stage: BootObserver['stage']) {
  if (progress.stage === 'download') {
    const mib = (bytes: number) => (bytes / 1024 ** 2).toFixed(1);
    const size = progress.total ? `${mib(progress.loaded)} / ${mib(progress.total)} MiB` : `${mib(progress.loaded)} MiB`;
    stage('kernel', `Loading ${progress.what}   ${size}`);
  }
  if (progress.stage === 'compiled') stage('kernel',
    GUEST_BOOT_PACK ? 'Kernel compiled. Loading compressed guest boot data.' : 'Kernel compiled. Opening guest disks.');
  if (progress.stage === 'memory') stage('linux', `Guest memory allocated   ${progress.mib} MiB`);
  if (progress.stage === 'start') stage('linux', 'Linux kernel started. Waiting for Debian.');
}

async function bootKernel(output: NativeOutput, observer?: BootObserver) {
  const [{ createKernel, domCodeToLinux }, compressedKernel] = await Promise.all([
    import('unkernel/web'),
    staticAsset('./unkernel/' + GUEST_KERNEL),
  ]);
  if (!compressedKernel.body) throw new Error('The compressed kernel has no data.');
  const kernel = new Response(compressedKernel.body.pipeThrough(new DecompressionStream('gzip')), {
    headers: { 'Content-Type': 'application/wasm' },
  });
  let activeObserver = observer;
  const decoder = new TextDecoder();
  let partial = '';
  let kernelLines: string[] = [];
  const vm = await createKernel({
    kernel,
    worker: true,
    distro: guestImage('debian.erofs'),
    disks: [{ kind: 'http', url: guestImage('inspector.ext4') }],
    memoryMiB: 768,
    gpu: true,
    gl: { eager: true },
    display: { width: output.width, height: output.height },
    onProgress: progress => {
      if (activeObserver) reportKernelProgress(progress, activeObserver.stage);
    },
    onOutput: bytes => {
      if (!activeObserver) return;
      const lines = (partial + decoder.decode(bytes, { stream: true })).split('\n');
      partial = (lines.pop() ?? '').slice(-500);
      const next = lines.filter(line => /^\[\s*\d+\.\d+\]/.test(line));
      if (!next.length) return;
      kernelLines = [...kernelLines, ...next.map(line => line.trimEnd().slice(0, 220))].slice(-6);
      activeObserver.output(kernelLines);
    },
  });
  try {
    const readAhead = (await checked(vm, 'sh', ['-ec', `
install -d -m 0700 -o user -g user ${xdg}
mkdir -p /run/udev/data /run/udev/tags/seat
# The guest disk is served in ranges. Avoid reading unused pages of large libraries.
cat /sys/block/wdb/queue/read_ahead_kb
echo 0 > /sys/block/wdb/queue/read_ahead_kb
for event in /sys/class/input/event*; do
  case "$(cat "$event/device/name")" in
    "kwinput keyboard") type=KEYBOARD ;;
    "kwinput mouse"|"kwinput tablet") type=MOUSE ;;
    *) continue ;;
  esac
  id=c$(cat "$event/dev")
  printf 'I:1\\nE:ID_INPUT=1\\nE:ID_INPUT_%s=1\\nE:ID_SEAT=seat0\\nG:seat\\nQ:seat\\n' "$type" > "/run/udev/data/$id"
  touch "/run/udev/tags/seat/$id"
done
`], { user: 'root' })).trim();
    const exec = (file: string, args: string[], options?: ExecOptions) =>
      vm.exec(file, args, { signal: AbortSignal.timeout(30_000), ...options, encoding: 'utf8', env: { ...settings, ...options?.env } });
    const write = async (path: string, input: Uint8Array | string) => {
      await checked(vm, 'sh', ['-ec', 'umask 077; cat > "$1"', 'write', path], { input });
    };
    const restoreReadAhead = () => checked(vm, 'sh', ['-ec', 'echo "$1" > /sys/block/wdb/queue/read_ahead_kb',
      'readahead', readAhead], { user: 'root' });
    return { vm, domCodeToLinux, exec, write, restoreReadAhead };
  } catch (error) {
    vm.stop();
    throw error;
  } finally {
    activeObserver = undefined;
  }
}

let guest: ReturnType<typeof bootKernel> | undefined;
let desktopGuest: typeof guest;
let greeterChecks = 0;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
function getGuest(output: NativeOutput, observer?: BootObserver) {
  clearTimeout(idleTimer);
  if (guest) {
    observer?.stage('linux', 'Connecting to the existing Linux guest.');
    return guest;
  }
  const pending = bootKernel(output, observer);
  guest = pending;
  void pending.then(({ vm }) => {
    void vm.exited.then(() => { if (guest === pending) guest = undefined; });
  }, () => { if (guest === pending) guest = undefined; });
  return pending;
}

const validationOutput = { width: 960, height: 540, scale: 1 };
export async function checkGreeter(source: GreeterSource) {
  const pending = getGuest(validationOutput);
  greeterChecks++;
  try {
    await prepareBrowserGreeter(await pending, source, runtime + '/check');
  } finally {
    greeterChecks--;
    if (guest === pending && desktopGuest !== pending && !greeterChecks) {
      idleTimer = setTimeout(() => {
        if (guest !== pending || desktopGuest === pending || greeterChecks) return;
        guest = undefined;
        void pending.then(({ vm }) => vm.stop(), () => {});
      }, 15_000);
    }
  }
}

export function monitorLua(output: NativeOutput) {
  return `hl.monitor({ output = "Virtual-1", mode = "preferred", position = "auto", scale = ${output.scale} })\n`;
}

function greeterFontSize({ width, height, scale }: NativeOutput) {
  const target = 16 * Math.max(1, Math.min(width / 1920, height / 1080)) / scale;
  return [12, 14, 16, 18, 20, 22, 24, 28, 32].reduce((size, candidate) =>
    Math.abs(candidate - target) < Math.abs(size - target) ? candidate : size, 16);
}

export async function openNative(
  container: HTMLElement,
  initialMode: NativeLaunchMode,
  appearance: Appearance,
  bindings: HardwareBindings,
  initialOutput: NativeOutput,
  onHardware: (update: { state: HardwareState; control: HardwareControl }) => void,
  onGreeter: (running: boolean) => void,
  onDisconnect: (reason: string) => void,
  onInput: BindInputObserver | undefined,
  onBarFailure: (error: unknown) => void,
  previewConfig?: { source?: ConfigSource; workspaceRules: WorkspaceRule[]; overrideAppearance: boolean; notify(message: PreviewMessage): void },
  boot?: BootObserver,
) {
  const viewport = container.parentElement;
  if (!viewport) throw new Error('The native preview has no viewport.');
  const canvas = document.createElement('canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Hyprland desktop');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('The preview canvas is unavailable.');
  const pending = getGuest(initialOutput, boot);
  const session = await pending;
  desktopGuest = pending;
  const { vm } = session;
  const gpu = vm.gl?.gpu;
  const evdev = vm.evdev;
  if (!gpu || !evdev) {
    if (guest === pending) guest = undefined;
    if (desktopGuest === pending) desktopGuest = undefined;
    vm.stop();
    throw new Error('The browser guest could not enable graphics and input.');
  }
  const inputController = new AbortController();
  let raf = 0;
  let actualSize = false;
  let previousScroll: { left: number; top: number } | undefined;
  let closed = false;
  let running = false;
  let compositor: Subprocess | undefined;
  let locker: Subprocess | undefined;
  let greeter: Subprocess | undefined;
  let terminalServer: Subprocess | undefined;
  let statusBarId: StatusBarId | undefined;
  let statusBarProcess: Subprocess | undefined;
  let statusBarPreview: WaybarPreview | undefined;
  let statusBarSlot = 0;
  const installedBars = new Set<StatusBarId>();
  let watcher: ReturnType<typeof watchBrowserSource> | undefined;
  const apps = new Set<Subprocess>();
  const hardware = createPreviewHardware();
  hardware.reset(bindings, (state, control) => onHardware({ state, control }));
  let env: Record<string, string> = {};
  let current = {
    mode: initialMode, output: initialOutput, appearance, bindings, source: previewConfig?.source,
    workspaceRules: previewConfig?.workspaceRules ?? [], overridden: previewConfig?.overrideAppearance ?? false,
  };

  const fit = () => {
    const scale = Math.min(viewport.clientWidth / canvas.width, viewport.clientHeight / canvas.height);
    container.style.scale = actualSize || !scale ? 'none' : String(scale);
  };
  const fitObserver = new ResizeObserver(fit);
  const draw = () => {
    raf = 0;
    if (closed) return;
    const scanout = gpu.scanout;
    if (scanout) {
      if (canvas.width !== scanout.width || canvas.height !== scanout.height) {
        canvas.width = scanout.width;
        canvas.height = scanout.height;
        fit();
      }
      gpu.drawFrame(ctx);
    }
  };

  const hyprctl = async (args: string[]) => (await checked(vm, 'hyprctl', args, { env: { ...settings, ...env } })).trim();
  const publish = (message: PreviewMessage) => previewConfig?.notify(message);
  async function spawn(file: string, args: string[], options?: SpawnOptions, output?: (text: string) => void) {
    const process = await vm.spawn(file, args, { pty: false, ...options, timeout: 30_000, env: { ...settings, ...env, ...options?.env } });
    void process.stdin.close().catch(() => {});
    consume(process.stdout, output ?? (() => {}));
    consume(process.stderr, output ?? (() => {}));
    return process;
  }
  async function launch(file: string, args: string[], options?: SpawnOptions, output?: (text: string) => void) {
    const process = await spawn(file, args, options, output);
    apps.add(process);
    void process.ended.then(() => apps.delete(process), () => apps.delete(process));
    return process;
  }

  async function closeGreeter() {
    const process = greeter;
    greeter = undefined;
    if (!process) return;
    await stopProcess(process);
    onGreeter(false);
  }

  async function launchStatusBar(id: StatusBarId, slot: number, preview?: WaybarPreview) {
    const entry: StatusBar = statusBars[id];
    const path = statusBarAsset(id);
    if (!path) throw new Error(entry.label + ' is unavailable in this build.');
    const directory = runtime + '/status-bars/' + id;
    if (!installedBars.has(id)) {
      const response = await fetch(asset(path), { signal: AbortSignal.any([inputController.signal, AbortSignal.timeout(60_000)]) });
      if (!response.ok) throw new Error(entry.label + ' could not be downloaded.');
      await checked(vm, 'mkdir', ['-p', '--', directory]);
      await checked(vm, 'tar', ['-xz', '-C', directory], { input: new Uint8Array(await response.arrayBuffer()) });
      installedBars.add(id);
    }
    const config = directory + '/config-' + slot;
    await checked(vm, 'rm', ['-rf', '--', config]);
    await checked(vm, 'mkdir', ['-p', '--', config]);
    await Promise.all(Object.entries(preview?.files ?? entry.files)
      .map(([name, contents]) => session.write(config + '/' + name, contents)));
    let fontConfig = fonts;
    if (preview?.fonts?.size) {
      const fontDir = config + '/fonts';
      await checked(vm, 'mkdir', ['-p', '--', fontDir]);
      for (const [name, contents] of preview.fonts) await session.write(fontDir + '/' + name, contents);
      fontConfig = config + '/fonts.conf';
      await session.write(fontConfig, `<fontconfig><include>${fonts}</include><dir>${fontDir}</dir></fontconfig>`);
    }
    let log = '';
    const configured = Promise.withResolvers<boolean>();
    const process = await launch(directory + '/bin/' + entry.executable, entry.args, {
      cwd: config,
      env: { ...entry.env, LD_LIBRARY_PATH: directory + '/lib', FONTCONFIG_FILE: fontConfig },
    }, chunk => {
      log = (log + chunk).slice(-3000);
      if (log.includes(entry.ready)) configured.resolve(true);
    });
    const timeout = setTimeout(() => configured.resolve(false), 15_000);
    const ready = await Promise.race([configured.promise, process.ended.then(() => false, () => false)]);
    clearTimeout(timeout);
    if (ready && process.exitCode === null) return process;
    await stopProcess(process);
    throw new Error(entry.label + ' could not open. ' + log.trim().split('\n').at(-1));
  }

  async function setStatusBar(id: StatusBarId | undefined, preview?: WaybarPreview) {
    if (id !== 'waybar') preview = undefined;
    if (statusBarProcess && id === statusBarId && preview === statusBarPreview) return;
    const slot = 1 - statusBarSlot;
    const process = id ? await launchStatusBar(id, slot, preview) : undefined;
    const previous = statusBarProcess;
    statusBarId = id;
    statusBarPreview = preview;
    statusBarSlot = slot;
    statusBarProcess = process;
    await stopProcess(previous);
    if (process && id) {
      const onEnd = () => {
        if (closed || statusBarProcess !== process) return;
        statusBarProcess = statusBarId = undefined;
        onBarFailure(new Error(statusBars[id].label + ' stopped.'));
      };
      void process.ended.then(onEnd, onEnd);
    }
  }

  async function stopDesktop() {
    watcher?.stop();
    watcher = undefined;
    locker = greeter = undefined;
    terminalServer = statusBarProcess = undefined;
    const desktop = compositor;
    compositor = undefined;
    await Promise.all([...apps].map(app => stopProcess(app)));
    await stopProcess(desktop);
    env = {};
  }

  async function confirmOutput(output: NativeOutput) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const monitors: unknown = JSON.parse(await hyprctl(['-j', 'monitors']));
      const mode = Array.isArray(monitors) ? record(monitors[0]) : undefined;
      if (mode?.width === output.width && mode.height === output.height && mode.scale === output.scale) return;
      await delay(100);
    }
    throw new Error(`Hyprland could not set ${output.width} × ${output.height} at ${output.scale}×.`);
  }

  async function launchDesktop(next: typeof current, observer?: BootObserver) {
    await stopDesktop();
    vm.updateDisplaySize(next.output);
    const prelude = await (await staticAsset('./guest/preview-config.lua')).text();
    const lua = next.source?.format === 'lua' && (next.source.text.trim() || next.source.modules?.length) ? next.source : undefined;
    const staged = await stageBrowserSource(session, prelude, lua);
    const styledLock = safeLockStyle(lockConfig, next.source);
    await Promise.all([
      session.write(runtime + '/lock.conf', styledLock.config),
      session.write(runtime + '/paper.conf', safePaperConfig(companionFile(next.source, 'hyprpaper')?.text ?? '')),
      session.write(workspaceRulesPath, workspaceRulesLua(next.workspaceRules)),
      session.write(configPath, baseConfig + monitorLua(next.output) + staged.script
        + (!lua || next.overridden ? appearanceLua(next.appearance) : '')
        + `\ndofile("${workspaceRulesPath}")\n` + previewWorkspacesLua(staged.log)),
    ]);
    env = {
      HOME: staged.home, XDG_CONFIG_HOME: staged.configHome, XDG_CONFIG_DIRS: staged.configHome,
      LIBSEAT_BACKEND: 'seatd', SEATD_SOCK: '/run/seatd.sock', AQ_NO_MODIFIERS: '1',
      HYPRLAND_NO_SD_VARS: '1', HYPRLAND_NO_SD_NOTIFY: '1', HYPRLAND_NO_CRASHREPORTER: '1',
    };
    const args = ['--config', configPath];
    let log = '';
    observer?.stage('hyprland', next.mode === 'direct' ? 'Launching Hyprland. Waiting for Wayland.'
      : 'Launching through start-hyprland. Waiting for Wayland.');
    const desktop = await spawn(next.mode === 'start-hyprland' ? 'start-hyprland' : 'Hyprland',
      next.mode === 'start-hyprland' ? ['--no-nixgl', '--', ...args] : args, undefined,
      chunk => {
        log = (log + chunk).slice(-4000);
        if (!observer) return;
        const lines = log.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').split('\n');
        // Keep complete log lines and skip the launcher's ASCII banner.
        observer.output(lines.slice(1, -1).map(line => line.trim()).filter(line => /^\[|^(?:DEBUG|INFO|WARN|ERR)/.test(line))
          .slice(-6).map(line => line.slice(0, 220)));
      });
    compositor = desktop;
    let exit: PtyEnd | undefined;
    let started = false;
    const ended = desktop.ended.then(result => {
      exit = result;
      if (closed || !started || compositor !== desktop) return;
      const message = compositorExit(result);
      console.error(message, { launchMode: next.mode, graphics: vm.gl?.status, output: log.trim() });
      close();
      onDisconnect(message);
    });
    const wait = new AbortController();
    const ready = await Promise.race([
      ended.then(() => undefined),
      session.exec('sh', ['-ec', `
while :; do
  for lock in "$XDG_RUNTIME_DIR"/hypr/*/hyprland.lock; do
    [ -s "$lock" ] || continue
    if { IFS= read -r pid && IFS= read -r socket; } < "$lock" 2>/dev/null &&
       kill -0 "$pid" 2>/dev/null && [ -S "$XDG_RUNTIME_DIR/$socket" ]; then
      instance=\${lock%/*}
      printf '%s\\n%s\\n' "\${instance##*/}" "$socket"
      exit 0
    fi
  done
  sleep .04
done
`], { signal: AbortSignal.any([wait.signal, AbortSignal.timeout(30_000)]) }),
    ]).catch(() => undefined).finally(() => wait.abort());
    const [signature, socket] = ready?.exitCode === 0 ? ready.stdout.trim().split('\n') : [];
    if (!signature || !socket) {
      throw new Error((exit ? compositorExit(exit) : 'Hyprland could not start in the browser guest.')
        + ' ' + log.replace(/\x1b\[[\d;]*m/g, '').trim().split('\n').slice(-3).join(' '));
    }
    env.WAYLAND_DISPLAY = socket;
    env.HYPRLAND_INSTANCE_SIGNATURE = signature;
    observer?.stage('hyprland', 'Wayland is up. Checking the display and loading the wallpaper.');
    if (!running) await session.restoreReadAhead();
    const [errors] = await Promise.all([
      hyprctl(['configerrors']), confirmOutput(next.output), launch('hyprpaper', ['--config', runtime + '/paper.conf']),
    ]);
    if (errors && !next.source) throw new Error(errors);
    const sourceWatcher = watchBrowserSource({ ...staged, hasSource: Boolean(next.source) }, hardware,
      async dispatcher => await hyprctl(['dispatch', dispatcher]) === 'ok', publish);
    watcher = sourceWatcher;
    for (const notice of styledLock.skipped) sourceWatcher.note('skipped', notice.detail, notice.location);
    if (errors) for (const error of errors.split('\n')) sourceWatcher.note('error', error);
    await sourceWatcher.start(async path => {
      const tail = await vm.spawn('tail', ['-c', '+1', '-f', '-s', '0.08', '--', path], { pty: false });
      void tail.stdin.close().catch(() => {});
      void tail.stderr.cancel().catch(() => {});
      return { stdout: tail.stdout, stop: () => { void tail.close().catch(() => {}); } };
    });
    if (statusBarId) {
      try {
        await setStatusBar(statusBarId, statusBarPreview);
      } catch (error) {
        statusBarId = undefined;
        onBarFailure(error);
      }
    }
    // The caller can restore the previous desktop if this launch fails.
    if (exit) throw new Error(compositorExit(exit));
    started = true;
    observer = undefined;
  }

  const close = () => {
    if (closed) return;
    closed = true;
    inputController.abort();
    watcher?.stop();
    fitObserver.disconnect();
    cancelAnimationFrame(raf);
    gpu.onFrame = undefined;
    if (guest === pending) guest = undefined;
    if (desktopGuest === pending) desktopGuest = undefined;
    vm.stop();
    container.replaceChildren();
    viewport.removeAttribute('data-actual-size');
  };

  async function replaceDesktop(next: typeof current) {
    try {
      await launchDesktop(next);
      current = next;
    } catch (error) {
      if (!closed) {
        try {
          await launchDesktop(current);
        } catch {
          onDisconnect('The native preview could not restore the previous session.');
        }
      }
      throw error;
    }
  }

  try {
    boot?.stage('desktop', `Configuring virtual input and ${initialOutput.width} × ${initialOutput.height} output.`);
    const image = new Uint8Array(await (await staticAsset('./wallpaper.jpg')).arrayBuffer());
    await session.write(wallpaper, image);
    await spawn('seatd', ['-u', 'user'], { user: 'root', env: { SEATD_VTBOUND: '0' } });
    vm.updateDisplaySize(initialOutput);
    canvas.width = initialOutput.width;
    canvas.height = initialOutput.height;
    container.replaceChildren(canvas);
    fitObserver.observe(viewport);
    fit();
    const input = wireBindInput(canvas, viewport, evdev, session.domCodeToLinux, inputController.signal, onInput);
    gpu.onFrame = () => { if (running && !raf) raf = requestAnimationFrame(draw); };
    await launchDesktop(current, boot);
    running = true;
    draw();
    // Load the locker's binary and linked libraries after the desktop is available.
    window.setTimeout(() => {
      if (!closed && !locker) void session.exec('hyprlock', ['--version'], {
        signal: AbortSignal.any([inputController.signal, AbortSignal.timeout(12_000)]),
      }).catch(() => {});
    }, 500);
    void vm.exited.then(({ reason }) => { if (!closed) onDisconnect(reason || 'The browser guest stopped.'); });

    return {
      ...input,
      setStatusBar,
      async apply(values: Appearance, nextBindings: HardwareBindings) {
        if (await hyprctl(['eval', appearanceLua(values)]) !== 'ok') throw new Error('Hyprland rejected the appearance settings.');
        current = { ...current, appearance: values, bindings: nextBindings, overridden: true };
        hardware.setBindings(nextBindings);
      },
      async applySource(source: ConfigSource | undefined, values: Appearance, nextBindings: HardwareBindings, workspaceRules: WorkspaceRule[], overridden: boolean) {
        await replaceDesktop({ ...current, source, appearance: values, bindings: nextBindings, workspaceRules, overridden });
        hardware.setBindings(nextBindings);
      },
      async focusWorkspace(selector: string) {
        const target = selector.startsWith('special:')
          ? `hl.dsp.workspace.toggle_special(${JSON.stringify(selector.slice(8))})`
          : `hl.dsp.focus({ workspace = ${JSON.stringify(selector)} })`;
        if (await hyprctl(['dispatch', target]) !== 'ok') throw new Error('Hyprland could not switch workspaces.');
      },
      async setWorkspaceRule(rule: WorkspaceRule) {
        const rules = [...current.workspaceRules.filter(item => item.selector !== rule.selector), rule];
        await session.write(workspaceRulesPath, workspaceRulesLua(rules));
        try {
          if (await hyprctl(['eval', workspaceRulesLua([rule])]) !== 'ok') {
            throw new Error('Hyprland rejected the workspace layout.');
          }
        } catch (error) {
          await session.write(workspaceRulesPath, workspaceRulesLua(current.workspaceRules));
          throw error;
        }
        current = { ...current, workspaceRules: rules };
      },
      async restart(mode: NativeLaunchMode, values: Appearance, nextBindings: HardwareBindings, output: NativeOutput) {
        await replaceDesktop({ ...current, mode, output, appearance: values, bindings: nextBindings });
        hardware.reset(nextBindings, (state, control) => onHardware({ state, control }));
      },
      async resize(output: NativeOutput) {
        vm.updateDisplaySize(output);
        try {
          if (await hyprctl(['eval', monitorLua(output)]) !== 'ok') throw new Error('Hyprland rejected the monitor rule.');
          await confirmOutput(output);
          current = { ...current, output };
        } catch {
          await replaceDesktop({ ...current, output });
        }
      },
      setActualSize(actual: boolean) {
        if (actual === actualSize) return;
        if (actualSize) previousScroll = { left: viewport.scrollLeft, top: viewport.scrollTop };
        actualSize = actual;
        viewport.toggleAttribute('data-actual-size', actual);
        fit();
        if (actual) viewport.scrollTo(previousScroll ?? {
          left: (viewport.scrollWidth - viewport.clientWidth) / 2,
          top: (viewport.scrollHeight - viewport.clientHeight) / 2,
        });
      },
      async hardware(action: HardwareAction) { hardware.apply(action); },
      async terminal() {
        const socket = xdg + '/foot-' + env.HYPRLAND_INSTANCE_SIGNATURE + '.sock';
        if (!terminalServer || terminalServer.exitCode !== null) {
          const child = await launch('foot', ['--config=/dev/null', '--override=colors-dark.alpha=0.88',
            '--font=Terminus:pixelsize=16', '--server=' + socket], { env: { FONTCONFIG_FILE: fonts } });
          const wait = new AbortController();
          try {
            const ready = await Promise.race([
              session.exec('sh', ['-ec', 'until [ -S "$1" ]; do sleep .025; done', 'foot', socket],
                { signal: AbortSignal.any([wait.signal, AbortSignal.timeout(15_000)]) }).then(result => result.exitCode === 0),
              child.ended.then(() => false),
            ]);
            if (!ready) throw new Error('Foot could not start its terminal server.');
            terminalServer = child;
          } catch (error) {
            await stopProcess(child);
            throw error;
          } finally {
            wait.abort();
          }
        }
        await checked(vm, 'footclient', ['--server-socket=' + socket, '--no-wait', '--app-id=foot', '--title=Preview terminal'],
          { env: { ...settings, ...env } });
      },
      async lock() {
        let log = '';
        const locked = Promise.withResolvers<boolean>();
        const child = await launch('hyprlock', ['--immediate-render', '--no-fade-in', '--config', runtime + '/lock.conf'], {
          env: { DBUS_SYSTEM_BUS_ADDRESS: 'unix:path=' + runtime + '/no-system-bus' },
        }, chunk => {
          log = (log + chunk).slice(-4000);
          if (log.includes('onLockLocked called')) locked.resolve(true);
        });
        locker = child;
        const timeout = setTimeout(() => locked.resolve(false), 20_000);
        const ready = await Promise.race([locked.promise, child.ended.then(() => false, () => false)]);
        clearTimeout(timeout);
        if (ready && child.exitCode === null) return;
        locker = undefined;
        await stopProcess(child, 'SIGUSR1');
        throw new Error('Hyprlock did not confirm the lock. ' + log.trim().split('\n').at(-1));
      },
      async unlock() {
        const child = locker;
        locker = undefined;
        const result = await stopProcess(child, 'SIGUSR1', 15_000);
        if (result?.type !== 'exit' || result.code !== 0) throw new Error('Hyprlock did not unlock.');
      },
      async greeter(source: GreeterSource, progress?: (detail: string) => void) {
        progress?.('Checking the greeter configuration.');
        const args = await prepareBrowserGreeter(session, source, runtime + '/greeter');
        await closeGreeter();
        progress?.('Opening the login screen.');
        const appId = 'hyprland-inspector-greeter';
        const child = await launch('foot', [
          '--fullscreen', '--app-id=' + appId, `--font=Terminus:pixelsize=${greeterFontSize(current.output)}`,
          '--config=' + runtime + '/greeter.ini', '--term=xterm-256color', '--', ...args,
        ], { env: { FONTCONFIG_FILE: fonts } });
        greeter = child;
        void child.ended.then(() => {
          if (greeter !== child) return;
          greeter = undefined;
          onGreeter(false);
        }, () => {});
        for (let attempt = 0; attempt < 80 && greeter === child; attempt++) {
          const clients: unknown = JSON.parse(await hyprctl(['-j', 'clients']));
          if (greeter === child && Array.isArray(clients) && clients.some((client: unknown) => {
            const window = record(client);
            return window?.class === appId && window.mapped === true;
          })) {
            onGreeter(true);
            return;
          }
          await delay(100);
        }
        await closeGreeter();
        throw new Error('The greeter did not open a window.');
      },
      closeGreeter,
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
