import type { BootProgress, ExecOptions, InstanceStats, KernelHandle, MemoryFs, PtyEnd, SpawnOptions, Subprocess } from 'unkernel/web';
import { appearanceDiffLua, appearanceLua, record, type Appearance } from './appearance';
import { wireBindInput, type BindInputObserver } from './bind-keys';
import { prepareBrowserGreeter } from './browser-greeter';
import { stageBrowserSource, watchBrowserSource } from './browser-source';
import { companionFile, lockConfig, previewWallpaper, safePaperConfig } from './companion-config';
import type { ConfigSource } from './config';
import type { GreeterSource } from './greeter-config';
import { startEventBridge, startHyprBridge, type HyprBridge } from './guest-ipc';
import type { HardwareAction, HardwareBindings } from './hardware';
import { browserTimezone } from './hyprlock-config';
import type { HardwareControl, HardwareState, NativeOutput } from './native-settings';
import type { PreviewMessage } from './preview-events';
import { createPreviewHardware, safeLockStyle } from './preview-source';
import { waybarAsset, waybarDefaults } from './status-bars';
import { bootSnapshotKey, clearBootSnapshots, loadBootSnapshot, saveBootSnapshot, supportsOpfsSnapshots, type BootSnapshotInfo } from './vm-snapshot';
import type { WallpaperFitMode } from './wallpaper';
import type { WaybarPreview } from './waybar-config';
import { workspaceRulesLua, type WorkspaceRule } from './workspaces';

declare const GUEST_IMAGE_VERSION: string;
declare const GUEST_KERNEL_SMP: string;
declare const GUEST_KERNEL_UP: string;
declare const GUEST_PRELUDE_PATH: string;

const runtime = '/home/user/.inspector';
const liveMount = runtime + '/live';
const xdg = '/run/user/1000';
const fonts = runtime + '/fonts.conf';
const settings = { XDG_RUNTIME_DIR: xdg, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' };
const baseConfig = `
hl.config({
  misc = { disable_hyprland_logo = true, disable_hyprland_guiutils_check = true, disable_splash_rendering = true, disable_watchdog_warning = true, force_default_wallpaper = 0 },
  xwayland = { enabled = false },
  ecosystem = { no_update_news = true, no_donation_nag = true },
  cursor = { no_hardware_cursors = 1 },
  general = { layout = "dwindle" },
  input = { follow_mouse = 1 },
})
`;
const asset = (path: string) => new URL(path, document.baseURI).href;
const guestDistroUrl = () => asset(`./guest/${GUEST_IMAGE_VERSION}/inspector.erofs`);
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

let cachedSdk: Promise<typeof import('unkernel/web')> | undefined;
let cachedPrelude: Promise<string> | undefined;
let cachedKernel: { cpus: number; promise: Promise<WebAssembly.Module> } | undefined;
let cachedWaybarTar: Promise<Uint8Array> | undefined;

function loadSdk() {
  return (cachedSdk ??= import('unkernel/web'));
}

function loadPrelude() {
  return (cachedPrelude ??= fetch(asset(GUEST_PRELUDE_PATH)).then(async response => {
    if (!response.ok) throw new Error('Preview Lua prelude is unavailable.');
    return response.text();
  }));
}

function loadWaybarTar(): Promise<Uint8Array> {
  const path = waybarAsset();
  if (!path) return Promise.reject(new Error(waybarDefaults.label + ' is unavailable in this build.'));
  if (cachedWaybarTar) return cachedWaybarTar;
  const promise = fetch(asset(path)).then(async response => {
    if (!response.ok || !response.body) throw new Error(waybarDefaults.label + ' could not be downloaded.');
    // Decompress gzip in the browser natively instead of burning emulated guest CPU on gunzip.
    return new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  });
  cachedWaybarTar = promise;
  promise.catch(() => { if (cachedWaybarTar === promise) cachedWaybarTar = undefined; });
  return promise;
}

export function extractTarToMemoryFs(fs: MemoryFs, root: string, tar: Uint8Array) {
  const decoder = new TextDecoder();
  const base = root.replace(/\/+$/, '');
  const dirs = new Set<string>();
  const ensureDir = (dir: string, mode = 0o755) => {
    if (!dir || dirs.has(dir)) return;
    fs.mkdirp(dir, { mode });
    dirs.add(dir);
  };
  ensureDir(base, 0o755);
  let off = 0;
  while (off + 512 <= tar.length) {
    const hdr = tar.subarray(off, off + 512);
    let empty = true;
    for (let i = 0; i < 512; i++) {
      if (hdr[i] !== 0) { empty = false; break; }
    }
    if (empty) break;
    const rawName = decoder.decode(hdr.subarray(0, 100)).replace(/\0.*$/, '');
    const prefix = decoder.decode(hdr.subarray(345, 500)).replace(/\0.*$/, '');
    const name = (prefix ? `${prefix}/${rawName}` : rawName).replace(/^\.?\//, '').replace(/\/+$/, '');
    const mode = Number.parseInt(decoder.decode(hdr.subarray(100, 108)).replace(/\0.*$/, '').trim(), 8) || 0o644;
    const size = Number.parseInt(decoder.decode(hdr.subarray(124, 136)).replace(/\0.*$/, '').trim(), 8) || 0;
    const type = hdr[156];
    off += 512;
    const data = tar.subarray(off, off + size);
    off += Math.ceil(size / 512) * 512;
    if (!name || name.startsWith('/') || name.split('/').includes('..')) continue;
    const full = `${base}/${name}`;
    if (type === 53) {
      ensureDir(full, mode || 0o755);
    } else if (type === 0 || type === 48) {
      const slash = full.lastIndexOf('/');
      if (slash > 0) ensureDir(full.slice(0, slash), 0o755);
      fs.writeFile(full, data, { mode });
    }
  }
}

function desiredCpus(canUseSmp: boolean) {
  return canUseSmp && (navigator.hardwareConcurrency || 2) >= 2 ? 2 : 1;
}

async function compileKernel(cpus: number, stage?: BootObserver['stage']): Promise<WebAssembly.Module> {
  if (cachedKernel && cachedKernel.cpus === cpus) return cachedKernel.promise;
  const file = cpus > 1 ? GUEST_KERNEL_SMP : GUEST_KERNEL_UP;
  const promise = (async () => {
    const response = await fetch(asset('./unkernel/' + file));
    if (!response.ok || !response.body) throw new Error(`Kernel asset ${file} is unavailable.`);
    const total = Number(response.headers.get('content-length') || 0);
    let loaded = 0;
    const metered = response.body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, controller) {
        loaded += chunk.byteLength;
        if (stage) {
          const mib = (bytes: number) => (bytes / 1024 ** 2).toFixed(1);
          stage('kernel', `Loading kernel   ${total ? `${mib(loaded)} / ${mib(total)} MiB` : `${mib(loaded)} MiB`}`);
        }
        controller.enqueue(chunk);
      },
    }));
    const wasmResponse = new Response(metered.pipeThrough(new DecompressionStream('gzip')), {
      headers: { 'Content-Type': 'application/wasm' },
    });
    const module = await WebAssembly.compileStreaming(wasmResponse);
    stage?.('kernel', 'Kernel compiled. Starting Linux.');
    return module;
  })();
  cachedKernel = { cpus, promise };
  promise.catch(() => { if (cachedKernel?.promise === promise) cachedKernel = undefined; });
  return promise;
}

/** Kick off SDK, kernel, and prelude fetches as soon as the page boots. */
export function prewarmRuntime() {
  if (!canStartNative()) return;
  void loadPrelude().catch(() => {});
  void loadSdk().then(sdk => compileKernel(desiredCpus(!sdk.webCpuBlocker({ worker: true })), emitBootStage)).catch(() => {});
}

/** Boot the Linux guest early so remote config fetches overlap with kernel startup. */
export function prewarmGuest(output: NativeOutput) {
  if (!canStartNative()) return;
  void getGuest(output).catch(() => {});
}

/** Download and decompress the Waybar archive while the desktop boots. */
export function prewarmWaybar() {
  if (!waybarAsset() || !canStartNative()) return;
  void loadWaybarTar().catch(() => {});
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

async function stopProcess(process?: Subprocess, signal = 'SIGKILL', grace = 300) {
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

let activeBootObserver: BootObserver | undefined;
let lastBootStage: { step: BootStep; detail: string } | undefined;
let lastBootLines: string[] = [];

function emitBootStage(step: BootStep, detail: string) {
  lastBootStage = { step, detail };
  activeBootObserver?.stage(step, detail);
}

function emitBootOutput(lines: string[]) {
  lastBootLines = lines;
  activeBootObserver?.output(lines);
}

function reportKernelProgress(progress: BootProgress, stage: BootObserver['stage']) {
  if (progress.stage === 'memory') stage('linux', `Guest memory allocated   ${progress.mib} MiB`);
  if (progress.stage === 'start') stage('linux', 'Linux kernel started. Waiting for Debian.');
}

export interface GuestDiagnostics {
  boot: BootSnapshotInfo;
  memoryMiB: number;
  stats: InstanceStats;
}

let bootSnapshotGeneration = 0;
let activeBootInfo: BootSnapshotInfo | undefined;

async function bootKernel(output: NativeOutput) {
  const bootStart = performance.now();
  const sdk = await loadSdk();
  const { autoMemoryMiB, createKernel, decodeSnapshot, domCodeToLinux, encodeSnapshot, MemoryFs, webCpuBlocker } = sdk;
  const cpus = desiredCpus(!webCpuBlocker({ worker: true }));
  const memoryMiB = Math.min(768, Math.max(512, autoMemoryMiB().mib));
  const kernelFile = cpus > 1 ? GUEST_KERNEL_SMP : GUEST_KERNEL_UP;
  const snapKey = bootSnapshotKey(GUEST_IMAGE_VERSION, kernelFile, cpus, memoryMiB);
  const [kernel, cachedSnapshot] = await Promise.all([
    compileKernel(cpus, emitBootStage),
    loadBootSnapshot(snapKey, decodeSnapshot),
  ]);

  const decoder = new TextDecoder();
  let partial = '';
  let kernelLines: string[] = [];
  const baseKernelOptions = {
    kernel,
    worker: true as const,
    cpus,
    distro: guestDistroUrl(),
    memoryMiB,
    gpu: true,
    gl: { eager: true, forwarder: false },
    display: { width: output.width, height: output.height },
    onProgress: (progress: BootProgress) => {
      reportKernelProgress(progress, emitBootStage);
    },
    onOutput: (bytes: Uint8Array) => {
      if (!activeBootObserver) return;
      const lines = (partial + decoder.decode(bytes, { stream: true })).split('\n');
      partial = (lines.pop() ?? '').slice(-500);
      const next = lines.filter(line => /^\[\s*\d+\.\d+\]/.test(line));
      if (!next.length) return;
      kernelLines = [...kernelLines, ...next.map(line => line.trimEnd().slice(0, 220))].slice(-6);
      emitBootOutput(kernelLines);
    },
  };

  let vm: KernelHandle | undefined;
  let restoredFromSnapshot = false;
  const bootInfo: BootSnapshotInfo = {
    mode: 'cold',
    bootMs: 0,
    snapshotState: supportsOpfsSnapshots() ? 'none' : 'unsupported',
  };
  activeBootInfo = bootInfo;

  if (cachedSnapshot) {
    emitBootStage('linux', 'Restoring Linux from cached snapshot.');
    try {
      vm = await createKernel({ ...baseKernelOptions, restore: cachedSnapshot.snapshot, transferRestore: true });
      restoredFromSnapshot = true;
      bootInfo.mode = 'snapshot';
      bootInfo.snapshotBytes = cachedSnapshot.compressedBytes;
      bootInfo.snapshotState = 'cached';
    } catch (error) {
      console.warn('Boot snapshot restore failed; falling back to cold boot.', error);
      partial = '';
      kernelLines = [];
      void clearBootSnapshots();
    }
  }

  if (!vm) {
    vm = await createKernel(baseKernelOptions);
  }

  try {
    const liveFs: MemoryFs = new MemoryFs();
    if (restoredFromSnapshot) {
      emitBootStage('desktop', `Restored seatd and input devices (${cpus} ${cpus === 1 ? 'CPU' : 'CPUs'}).`);
      await vm.mount(liveMount, liveFs);
    } else {
      emitBootStage('desktop', `Preparing input devices and seatd (${cpus} ${cpus === 1 ? 'CPU' : 'CPUs'}).`);
      await checked(vm, '/usr/local/bin/inspector-ipc', ['init'], {
        user: 'root',
        timeout: 120_000,
        signal: AbortSignal.timeout(120_000),
      });
      if (supportsOpfsSnapshots()) {
        try {
          const saveGen = bootSnapshotGeneration;
          const snap = await vm.snapshot({ dropCaches: true });
          const encoded = encodeSnapshot(snap);
          if (saveGen === bootSnapshotGeneration) {
            bootInfo.snapshotState = 'saving';
            void saveBootSnapshot(snapKey, encoded).then(bytes => {
              if (saveGen !== bootSnapshotGeneration) {
                void clearBootSnapshots();
                return;
              }
              if (bytes !== undefined) {
                bootInfo.snapshotBytes = bytes;
                bootInfo.snapshotState = 'cached';
              } else {
                bootInfo.snapshotState = 'none';
              }
            });
          }
        } catch {
          bootInfo.snapshotState = 'none';
        }
      }
      await vm.mount(liveMount, liveFs);
    }
    bootInfo.bootMs = Math.round(performance.now() - bootStart);

    const exec = (file: string, args: string[], options?: ExecOptions) =>
      vm.exec(file, args, { signal: AbortSignal.timeout(30_000), ...options, encoding: 'utf8', env: { ...settings, ...options?.env } });
    const write = async (path: string, input: Uint8Array | string) => {
      if (path.startsWith(liveMount + '/')) {
        liveFs.writeFile(path.slice(liveMount.length), input, { mode: 0o600 });
        return;
      }
      await checked(vm, 'sh', ['-ec', 'umask 077; cat > "$1"', 'write', path], { input });
    };
    return { vm, liveFs, domCodeToLinux, exec, write, bootInfo };
  } catch (error) {
    vm.stop();
    throw error;
  } finally {
    activeBootObserver = undefined;
  }
}

export async function clearBootCache() {
  bootSnapshotGeneration++;
  if (activeBootInfo) {
    activeBootInfo.snapshotBytes = undefined;
    activeBootInfo.snapshotState = supportsOpfsSnapshots() ? 'none' : 'unsupported';
  }
  await clearBootSnapshots();
}

let guest: ReturnType<typeof bootKernel> | undefined;
let guestBooting = false;
let desktopGuest: typeof guest;
let greeterChecks = 0;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
function getGuest(output: NativeOutput, observer?: BootObserver) {
  clearTimeout(idleTimer);
  if (guest) {
    if (guestBooting) {
      if (observer) {
        activeBootObserver = observer;
        if (lastBootStage) observer.stage(lastBootStage.step, lastBootStage.detail);
        if (lastBootLines.length) observer.output(lastBootLines);
      }
    } else {
      observer?.stage('linux', 'Connecting to the existing Linux guest.');
    }
    return guest;
  }
  activeBootObserver = observer;
  lastBootStage = undefined;
  lastBootLines = [];
  guestBooting = true;
  const pending = bootKernel(output);
  guest = pending;
  void pending.then(({ vm }) => {
    if (guest === pending) guestBooting = false;
    void vm.exited.then(() => { if (guest === pending) { guest = undefined; guestBooting = false; } });
  }, () => {
    if (guest === pending) { guest = undefined; guestBooting = false; }
  });
  return pending;
}

const validationOutput = { width: 960, height: 540, scale: 1 };
let greeterCheckRun = 0;
export async function checkGreeter(source: GreeterSource) {
  const pending = getGuest(validationOutput);
  greeterChecks++;
  try {
    const session = await pending;
    const dir = `${liveMount}/check-${++greeterCheckRun}`;
    await prepareBrowserGreeter(session, source, dir);
    session.liveFs.rm(`/check-${greeterCheckRun}`, { recursive: true, force: true });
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
  appearance: Appearance,
  bindings: HardwareBindings,
  initialOutput: NativeOutput,
  onHardware: (update: { state: HardwareState; control: HardwareControl }) => void,
  onGreeter: (running: boolean) => void,
  onDisconnect: (reason: string) => void,
  onInput: BindInputObserver | undefined,
  onBarFailure: (error: unknown) => void,
  previewConfig?: {
    source?: ConfigSource;
    workspaceRules: WorkspaceRule[];
    overrideAppearance: boolean;
    wallpaper?: { bytes?: Uint8Array; fitMode?: WallpaperFitMode };
    notify(message: PreviewMessage): void;
  },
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
  const [session, prelude] = await Promise.all([pending, loadPrelude()]);
  desktopGuest = pending;
  const { vm, liveFs } = session;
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
  let runSeq = 0;
  let companionSeq = 0;
  let previousRunDir: string | undefined;
  let compositor: Subprocess | undefined;
  let paperProcess: Subprocess | undefined;
  let locker: Subprocess | undefined;
  let greeter: Subprocess | undefined;
  let terminalServer: Subprocess | undefined;
  let terminalServerPromise: Promise<string> | undefined;
  let waybarEnabled = false;
  let waybarInstalled = false;
  let waybarInstallPromise: Promise<void> | undefined;
  let waybarProcess: Subprocess | undefined;
  let waybarPreview: WaybarPreview | undefined;
  let waybarSlot = 0;
  let waybarPending: { slot: number; enabled: boolean; preview?: WaybarPreview; promise: Promise<void> } | undefined;
  let workspaceRulesPath = `${liveMount}/workspaces-0.lua`;
  let currentPaperText = '';
  let wallpaperSeq = 0;
  let stagedWallpaperFile: string | undefined;
  let wallpaperPath = previewWallpaper;
  let wallpaperFitMode: WallpaperFitMode | undefined = previewConfig?.wallpaper?.fitMode;
  let hyprBridge: HyprBridge | undefined;

  function stageWallpaper(bytes?: Uint8Array) {
    const previous = stagedWallpaperFile;
    if (bytes) {
      const name = `/wallpaper-${++wallpaperSeq}.jpg`;
      liveFs.writeFile(name, bytes, { mode: 0o600 });
      stagedWallpaperFile = name;
      wallpaperPath = liveMount + name;
    } else {
      stagedWallpaperFile = undefined;
      wallpaperPath = previewWallpaper;
    }
    return previous;
  }
  if (previewConfig?.wallpaper?.bytes) stageWallpaper(previewConfig.wallpaper.bytes);
  let watcher: ReturnType<typeof watchBrowserSource> | undefined;
  const apps = new Set<Subprocess>();
  const hardware = createPreviewHardware();
  hardware.reset(bindings, (state, control) => onHardware({ state, control }));
  let env: Record<string, string> = {};
  let current = {
    output: initialOutput, appearance, bindings, source: previewConfig?.source,
    workspaceRules: previewConfig?.workspaceRules ?? [], overridden: previewConfig?.overrideAppearance ?? false,
  };

  const fit = () => {
    const scale = Math.min(viewport.clientWidth / canvas.width, viewport.clientHeight / canvas.height);
    container.style.scale = actualSize || !scale ? 'none' : String(scale);
  };
  const fitObserver = new ResizeObserver(fit);
  let firstPaintDone = false;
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
      if (!firstPaintDone) {
        firstPaintDone = true;
        // Pre-start foot server lazily after first real frame so first terminal click is instant.
        window.setTimeout(() => {
          if (!closed && running && !terminalServer && !terminalServerPromise) {
            void ensureTerminalServer().catch(() => {});
          }
        }, 150);
      }
    }
  };

  const hyprIpc = (command: string) => {
    if (!hyprBridge) return Promise.reject(new Error('Hyprland IPC is unavailable.'));
    return hyprBridge.request(command);
  };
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

  async function ensureTerminalServer(): Promise<string> {
    const socket = xdg + '/foot-' + env.HYPRLAND_INSTANCE_SIGNATURE + '.sock';
    if (terminalServer && terminalServer.exitCode === null) return socket;
    if (terminalServerPromise) return terminalServerPromise;
    const starting = (async () => {
      // Foot 1.28 binds ext-background-effect-v1 unconditionally and clears its blur region when
      // colors-dark.blur is off or alpha == 1.0. 0.99999 (0xfffe -> 8-bit 0xff) keeps the surface
      // 100% opaque while still advertising a full blur region so Hyprland controls opacity and blur.
      const ready = Promise.withResolvers<boolean>();
      let output = '';
      const child = await launch('foot', [
        '--config=/dev/null', '--override=colors-dark.alpha=0.99999',
        '--override=colors-dark.blur=yes', '--font=Terminus:pixelsize=16',
        '--log-no-syslog', '--print-pid=1', '--server=' + socket,
      ], { env: { FONTCONFIG_FILE: fonts } }, chunk => {
        output += chunk;
        if (output.includes('\n') && /^\d+\s*$/m.test(output)) ready.resolve(true);
      });
      const timeout = setTimeout(() => ready.resolve(false), 15_000);
      try {
        const ok = await Promise.race([ready.promise, child.ended.then(() => false, () => false)]);
        if (!ok || child.exitCode !== null) throw new Error('Foot could not start its terminal server.');
        terminalServer = child;
        void child.ended.then(() => { if (terminalServer === child) terminalServer = undefined; }, () => {});
        return socket;
      } catch (error) {
        await stopProcess(child);
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    })();
    terminalServerPromise = starting;
    try {
      return await starting;
    } finally {
      if (terminalServerPromise === starting) terminalServerPromise = undefined;
    }
  }

  async function closeGreeter() {
    const process = greeter;
    greeter = undefined;
    if (!process) return;
    await stopProcess(process);
    onGreeter(false);
  }

  async function ensureWaybarAssets() {
    if (waybarInstalled) return;
    if (!waybarInstallPromise) {
      waybarInstallPromise = (async () => {
        const tarBytes = await loadWaybarTar();
        if (closed) throw new Error('Preview closed.');
        extractTarToMemoryFs(liveFs, '/waybar', tarBytes);
        waybarInstalled = true;
      })();
      void waybarInstallPromise.finally(() => { waybarInstallPromise = undefined; });
    }
    await waybarInstallPromise;
  }

  function writeLockFontsConfig(configText: string) {
    const dirs: string[] = [];
    if (waybarPreview?.fonts?.size) {
      liveFs.rm('/hyprlock-fonts', { recursive: true, force: true });
      liveFs.mkdirp('/hyprlock-fonts', { mode: 0o700 });
      for (const [name, contents] of waybarPreview.fonts) liveFs.writeFile(`/hyprlock-fonts/${name}`, contents, { mode: 0o600 });
      dirs.push(`  <dir>${liveMount}/hyprlock-fonts</dir>`);
    }
    const wantsSystemFonts = !waybarInstalled || /^[ \t]*font_family[ \t]*=.*\b(?:dejavu|serif|sans)\b/im.test(configText);
    if (waybarInstalled) dirs.push(`  <dir>${liveMount}/waybar/fonts</dir>`);
    if (wantsSystemFonts) dirs.push('  <dir>/usr/share/fonts</dir>');
    const cacheDir = waybarInstalled && !wantsSystemFonts && !waybarPreview?.fonts?.size
      ? '/tmp/waybar-fc-cache'
      : '/tmp/hyprlock-fc-cache';
    const monoFallback = waybarInstalled ? 'JetBrains Mono' : 'DejaVu Sans Mono';
    const sansFallback = wantsSystemFonts ? 'DejaVu Sans' : monoFallback;
    const serifFallback = wantsSystemFonts ? 'DejaVu Serif' : monoFallback;
    const symbols = waybarInstalled ? '<family>Symbols Nerd Font</family><family>Noto Emoji</family>' : '';
    const codingAliases = [
      'Cascadia Code', 'Cascadia Mono', 'CaskaydiaCove Nerd Font', 'CaskaydiaMono Nerd Font',
      'JetBrainsMono Nerd Font', 'Fira Code', 'FiraCode Nerd Font', 'Hack', 'Hack Nerd Font',
      'Iosevka', 'MesloLGS NF', 'Source Code Pro', 'Victor Mono',
    ].map(name => `  <alias><family>${name}</family><accept><family>${monoFallback}</family></accept></alias>`).join('\n');
    const symbolFallback = waybarInstalled
      ? `  <match target="pattern">
    <edit name="family" mode="append"><string>Symbols Nerd Font</string></edit>
    <edit name="family" mode="append"><string>Noto Emoji</string></edit>
  </match>`
      : '';
    liveFs.writeFile('/hyprlock-fonts.conf', `<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
${dirs.join('\n')}
  <cachedir>${cacheDir}</cachedir>
  <alias><family>sans-serif</family><prefer><family>${sansFallback}</family>${symbols}</prefer></alias>
  <alias><family>serif</family><prefer><family>${serifFallback}</family>${symbols}</prefer></alias>
  <alias><family>monospace</family><prefer><family>${monoFallback}</family>${wantsSystemFonts ? '<family>DejaVu Sans Mono</family>' : ''}${symbols}</prefer></alias>
${codingAliases}
${symbolFallback}
</fontconfig>`, { mode: 0o600 });
    return `${liveMount}/hyprlock-fonts.conf`;
  }

  async function launchWaybar(slot: number, preview?: WaybarPreview) {
    const path = waybarAsset();
    if (!path) throw new Error(waybarDefaults.label + ' is unavailable in this build.');
    const directory = liveMount + '/waybar';
    await ensureWaybarAssets();
    const configRel = `/waybar-${slot}`;
    const config = liveMount + configRel;
    liveFs.rm(configRel, { recursive: true, force: true });
    liveFs.mkdirp(configRel, { mode: 0o700 });
    for (const [name, contents] of Object.entries(preview?.files ?? waybarDefaults.files)) {
      liveFs.writeFile(`${configRel}/${name}`, contents, { mode: 0o600 });
    }
    let userFontDir = '';
    if (preview?.fonts?.size) {
      const fontRel = `${configRel}/fonts`;
      liveFs.mkdirp(fontRel, { mode: 0o700 });
      for (const [name, contents] of preview.fonts) liveFs.writeFile(`${fontRel}/${name}`, contents, { mode: 0o600 });
      userFontDir = `<dir>${config}/fonts</dir>`;
    }
    const fontConfig = `${config}/fonts.conf`;
    liveFs.writeFile(`${configRel}/fonts.conf`, `<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  ${userFontDir}
  <dir>${directory}/fonts</dir>
  <dir>${runtime}/terminus</dir>
  <cachedir>/tmp/waybar-fc-cache</cachedir>
  <alias><family>sans-serif</family><prefer><family>JetBrains Mono</family><family>Symbols Nerd Font</family><family>Noto Emoji</family></prefer></alias>
  <alias><family>serif</family><prefer><family>JetBrains Mono</family><family>Symbols Nerd Font</family><family>Noto Emoji</family></prefer></alias>
  <alias><family>monospace</family><prefer><family>JetBrains Mono</family><family>Symbols Nerd Font</family><family>Noto Emoji</family></prefer></alias>
  <match target="pattern">
    <edit name="family" mode="append"><string>JetBrains Mono</string></edit>
    <edit name="family" mode="append"><string>Symbols Nerd Font</string></edit>
    <edit name="family" mode="append"><string>Noto Emoji</string></edit>
  </match>
</fontconfig>`, { mode: 0o600 });
    let log = '';
    const configured = Promise.withResolvers<boolean>();
    const process = await launch(directory + '/bin/' + waybarDefaults.executable, waybarDefaults.args, {
      cwd: config,
      env: { ...waybarDefaults.env, LD_LIBRARY_PATH: directory + '/lib', FONTCONFIG_FILE: fontConfig },
    }, chunk => {
      log = (log + chunk).slice(-3000);
      if (log.includes(waybarDefaults.ready)) configured.resolve(true);
    });
    const timeout = setTimeout(() => configured.resolve(false), 15_000);
    const ready = await Promise.race([configured.promise, process.ended.then(() => false, () => false)]);
    clearTimeout(timeout);
    if (ready && process.exitCode === null) return process;
    await stopProcess(process);
    throw new Error(waybarDefaults.label + ' could not open. ' + log.trim().split('\n').at(-1));
  }

  function setWaybar(enabled: boolean, preview?: WaybarPreview) {
    if (!enabled) preview = undefined;
    if (waybarPending && waybarPending.enabled === enabled && waybarPending.preview === preview) {
      return waybarPending.promise;
    }
    if (waybarProcess && !waybarPending && enabled === waybarEnabled && preview === waybarPreview) {
      return Promise.resolve();
    }
    const slot = ++waybarSlot;
    const task = (async () => {
      const process = enabled ? await launchWaybar(slot, preview) : undefined;
      if (closed || slot !== waybarSlot) {
        await stopProcess(process);
        return;
      }
      const previous = waybarProcess;
      waybarEnabled = enabled;
      waybarPreview = preview;
      waybarProcess = process;
      await stopProcess(previous);
      if (process && enabled) {
        const onEnd = () => {
          if (closed || waybarProcess !== process) return;
          waybarProcess = undefined;
          waybarEnabled = false;
          onBarFailure(new Error(waybarDefaults.label + ' stopped.'));
        };
        void process.ended.then(onEnd, onEnd);
      }
    })();
    const entry = { slot, enabled, preview, promise: task };
    waybarPending = entry;
    void task.finally(() => {
      if (waybarPending === entry) waybarPending = undefined;
    });
    return task;
  }

  async function stopDesktop() {
    waybarSlot++;
    waybarPending = undefined;
    watcher?.stop();
    watcher = undefined;
    hyprBridge?.stop();
    hyprBridge = undefined;
    locker = greeter = paperProcess = undefined;
    terminalServer = terminalServerPromise = waybarProcess = undefined;
    const desktop = compositor;
    compositor = undefined;
    const stopCompositor = async () => {
      if (!desktop) return;
      desktop.kill('SIGTERM');
      const result = await Promise.race([desktop.ended, delay(500)]);
      if (!result) await stopProcess(desktop, 'SIGKILL', 300);
    };
    await Promise.all([
      ...[...apps].map(app => stopProcess(app, 'SIGKILL', 300)),
      stopCompositor(),
    ]);
    env = {};
  }

  async function confirmOutput(output: NativeOutput) {
    for (let attempt = 0; attempt < 25; attempt++) {
      const monitors: unknown = JSON.parse(await hyprIpc('j/monitors'));
      const mode = Array.isArray(monitors) ? record(monitors[0]) : undefined;
      if (mode?.width === output.width && mode.height === output.height && mode.scale === output.scale) return;
      await delay(40);
    }
    throw new Error(`Hyprland could not set ${output.width} × ${output.height} at ${output.scale}×.`);
  }

  async function launchDesktop(next: typeof current, observer?: BootObserver) {
    await stopDesktop();
    firstPaintDone = false;
    vm.updateDisplaySize(next.output);
    const id = ++runSeq;
    const fifoPath = `${xdg}/events-${id}.fifo`;
    const lua = next.source?.format === 'lua' && (next.source.text.trim() || next.source.modules?.length) ? next.source : undefined;
    const staged = stageBrowserSource(liveFs, liveMount, id, prelude, fifoPath, lua);
    if (previousRunDir) liveFs.rm('/' + previousRunDir, { recursive: true, force: true });
    previousRunDir = staged.dir;

    const styledLock = safeLockStyle(lockConfig, next.source, wallpaperPath);
    const paperText = safePaperConfig(companionFile(next.source, 'hyprpaper')?.text ?? '', wallpaperPath, wallpaperFitMode);
    currentPaperText = paperText;
    const cSeq = ++companionSeq;
    const paperConfigPath = `${liveMount}/${staged.dir}/paper-${cSeq}.conf`;
    workspaceRulesPath = `${liveMount}/${staged.dir}/workspaces-${cSeq}.lua`;
    const configPath = `${liveMount}/${staged.dir}/hyprland.lua`;

    liveFs.writeFile(`/${staged.dir}/paper-${cSeq}.conf`, paperText, { mode: 0o600 });
    liveFs.writeFile(`/${staged.dir}/workspaces-${cSeq}.lua`, workspaceRulesLua(next.workspaceRules), { mode: 0o600 });
    liveFs.writeFile(`/${staged.dir}/hyprland.lua`, baseConfig + monitorLua(next.output) + staged.script
      + (!lua || next.overridden ? appearanceLua(next.appearance) : '')
      + `\ndofile("${workspaceRulesPath}")\n`, { mode: 0o600 });

    env = {
      HOME: staged.home, XDG_CONFIG_HOME: staged.configHome, XDG_CONFIG_DIRS: staged.configHome,
      LIBSEAT_BACKEND: 'seatd', SEATD_SOCK: '/run/seatd.sock', AQ_NO_MODIFIERS: '1',
      HYPRLAND_NO_SD_VARS: '1', HYPRLAND_NO_SD_NOTIFY: '1', HYPRLAND_NO_CRASHREPORTER: '1',
    };

    const sourceWatcher = watchBrowserSource(
      { ...staged, hasSource: Boolean(next.source) },
      hardware,
      async dispatcher => await hyprIpc(`/dispatch ${dispatcher}`) === 'ok',
      publish,
    );
    watcher = sourceWatcher;
    const eventPort = 5100 + id * 2;
    const hyprPort = eventPort + 1;
    const eventBridge = await startEventBridge(vm, eventPort, fifoPath, { ...settings, ...env }, sourceWatcher.acceptChunk);
    sourceWatcher.attach(eventBridge.stop);

    let log = '';
    observer?.stage('hyprland', 'Launching Hyprland. Waiting for Wayland.');
    const desktop = await spawn('Hyprland', ['--config', configPath], undefined, chunk => {
      log = (log + chunk).slice(-4000);
      if (!observer) return;
      const lines = log.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').split('\n');
      observer.output(lines.slice(1, -1).map(line => line.trim()).filter(line => /^\[|^(?:DEBUG|INFO|WARN|ERR)/.test(line))
        .slice(-6).map(line => line.slice(0, 220)));
    });
    compositor = desktop;

    let exit: PtyEnd | undefined;
    let started = false;
    const handleExit = (reason: string) => {
      if (closed || !started || compositor !== desktop) return;
      console.error(reason, { graphics: vm.gl?.status, output: log.trim() });
      close();
      onDisconnect(reason);
    };
    const ended = desktop.ended.then(result => {
      exit = result;
      handleExit(compositorExit(result));
    });

    const bridge = await Promise.race([
      ended.then(() => undefined),
      startHyprBridge(vm, hyprPort, xdg, { ...settings, ...env }, () => handleExit('Hyprland disconnected.')),
    ]);
    if (!bridge) {
      throw new Error((exit ? compositorExit(exit) : 'Hyprland could not start in the browser guest.')
        + ' ' + log.replace(/\x1b\[[\d;]*m/g, '').trim().split('\n').slice(-3).join(' '));
    }
    hyprBridge = bridge;
    env.WAYLAND_DISPLAY = bridge.socket;
    env.HYPRLAND_INSTANCE_SIGNATURE = bridge.signature;

    observer?.stage('hyprland', 'Wayland is up. Checking the display and loading the wallpaper.');
    const [errors, , paper] = await Promise.all([
      hyprIpc('/configerrors'),
      confirmOutput(next.output),
      launch('hyprpaper', ['--config', paperConfigPath]),
      sourceWatcher.waitReady(),
    ]);
    paperProcess = paper;
    if (errors && !next.source) throw new Error(errors);
    for (const notice of styledLock.skipped) sourceWatcher.note('skipped', notice.detail, notice.location);
    if (errors) for (const error of errors.split('\n')) sourceWatcher.note('error', error);
    sourceWatcher.publishReport();
    if (waybarEnabled && running) {
      try {
        await setWaybar(true, waybarPreview);
      } catch (error) {
        if (!closed && compositor === desktop) {
          waybarEnabled = false;
          onBarFailure(error);
        }
      }
    }
    if (exit) throw new Error(compositorExit(exit));
    started = true;
    observer = undefined;
  }

  const close = () => {
    if (closed) return;
    closed = true;
    inputController.abort();
    watcher?.stop();
    hyprBridge?.stop();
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
    void vm.exited.then(({ reason }) => { if (!closed) onDisconnect(reason || 'The browser guest stopped.'); });

    return {
      ...input,
      setWaybar,
      async apply(values: Appearance, nextBindings: HardwareBindings) {
        const lua = appearanceDiffLua(current.appearance, values);
        if (lua && await hyprIpc(`/eval ${lua}`) !== 'ok') throw new Error('Hyprland rejected the appearance settings.');
        current = { ...current, appearance: values, bindings: nextBindings, overridden: true };
        hardware.setBindings(nextBindings);
      },
      async applyCompanions(source: ConfigSource) {
        const paperText = safePaperConfig(companionFile(source, 'hyprpaper')?.text ?? '', wallpaperPath, wallpaperFitMode);
        const cSeq = ++companionSeq;
        const dir = previousRunDir ?? `run-${runSeq}`;
        if (paperText !== currentPaperText) {
          currentPaperText = paperText;
          const paperPath = `${liveMount}/${dir}/paper-${cSeq}.conf`;
          liveFs.writeFile(`/${dir}/paper-${cSeq}.conf`, paperText, { mode: 0o600 });
          const oldPaper = paperProcess;
          paperProcess = undefined;
          await stopProcess(oldPaper);
          paperProcess = await launch('hyprpaper', ['--config', paperPath]);
        }
        current = { ...current, source };
      },
      async applyWallpaper(bytes: Uint8Array | undefined, fitMode: WallpaperFitMode | undefined) {
        const previousFile = stageWallpaper(bytes);
        wallpaperFitMode = fitMode;
        const paperText = safePaperConfig(companionFile(current.source, 'hyprpaper')?.text ?? '', wallpaperPath, wallpaperFitMode);
        const cSeq = ++companionSeq;
        const dir = previousRunDir ?? `run-${runSeq}`;
        if (paperText !== currentPaperText) {
          currentPaperText = paperText;
          const paperPath = `${liveMount}/${dir}/paper-${cSeq}.conf`;
          liveFs.writeFile(`/${dir}/paper-${cSeq}.conf`, paperText, { mode: 0o600 });
          const oldPaper = paperProcess;
          paperProcess = undefined;
          await stopProcess(oldPaper);
          paperProcess = await launch('hyprpaper', ['--config', paperPath]);
        }
        if (previousFile) liveFs.rm(previousFile, { force: true });
      },
      async applySource(source: ConfigSource | undefined, values: Appearance, nextBindings: HardwareBindings, workspaceRules: WorkspaceRule[], overridden: boolean) {
        await replaceDesktop({ ...current, source, appearance: values, bindings: nextBindings, workspaceRules, overridden });
        hardware.setBindings(nextBindings);
      },
      async focusWorkspace(selector: string) {
        const target = selector.startsWith('special:')
          ? `hl.dsp.workspace.toggle_special(${JSON.stringify(selector.slice(8))})`
          : `hl.dsp.focus({ workspace = ${JSON.stringify(selector)} })`;
        if (await hyprIpc(`/dispatch ${target}`) !== 'ok') throw new Error('Hyprland could not switch workspaces.');
      },
      async resetSubmap() {
        if (await hyprIpc('/dispatch hl.dsp.submap("reset")') !== 'ok') throw new Error('Hyprland could not reset the submap.');
      },
      async setWorkspaceRule(rule: WorkspaceRule) {
        const rules = [...current.workspaceRules.filter(item => item.selector !== rule.selector), rule];
        const cSeq = ++companionSeq;
        const dir = previousRunDir ?? `run-${runSeq}`;
        workspaceRulesPath = `${liveMount}/${dir}/workspaces-${cSeq}.lua`;
        liveFs.writeFile(`/${dir}/workspaces-${cSeq}.lua`, workspaceRulesLua(rules), { mode: 0o600 });
        if (await hyprIpc(`/eval ${workspaceRulesLua([rule])}`) !== 'ok') {
          throw new Error('Hyprland rejected the workspace layout.');
        }
        current = { ...current, workspaceRules: rules };
      },
      async resize(output: NativeOutput) {
        vm.updateDisplaySize(output);
        try {
          if (await hyprIpc(`/eval ${monitorLua(output)}`) !== 'ok') throw new Error('Hyprland rejected the monitor rule.');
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
        const socket = await ensureTerminalServer();
        await checked(vm, 'footclient', ['--server-socket=' + socket, '--no-wait', '--app-id=foot', '--title=Preview terminal'],
          { env: { ...settings, ...env } });
      },
      async lock() {
        const now = new Date();
        const styledLock = safeLockStyle(lockConfig, current.source, wallpaperPath, now);
        if (styledLock.needsExtendedFonts && !waybarInstalled && waybarAsset()) {
          try { await ensureWaybarAssets(); } catch { /* Fall back to base guest fonts when unavailable. */ }
        }
        const dir = previousRunDir ?? `run-${runSeq}`;
        const cSeq = ++companionSeq;
        const lockConfigPath = `${liveMount}/${dir}/lock-${cSeq}.conf`;
        liveFs.writeFile(`/${dir}/lock-${cSeq}.conf`, styledLock.config, { mode: 0o600 });
        const lockFontConfig = writeLockFontsConfig(styledLock.config);
        let log = '';
        const locked = Promise.withResolvers<boolean>();
        const child = await launch('hyprlock', ['--immediate-render', '--no-fade-in', '--config', lockConfigPath], {
          env: {
            DBUS_SYSTEM_BUS_ADDRESS: 'unix:path=' + runtime + '/no-system-bus',
            FONTCONFIG_FILE: lockFontConfig,
            TZ: browserTimezone(now),
            USER: 'user',
          },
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
        const gDir = `${liveMount}/greeter-${++companionSeq}`;
        const args = await prepareBrowserGreeter(session, source, gDir);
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
        const mapped = await Promise.race([
          hyprBridge?.waitForWindow(appId, 8000) ?? Promise.resolve(false),
          child.ended.then(() => false, () => false),
        ]);
        if (mapped && greeter === child) {
          onGreeter(true);
          return;
        }
        await closeGreeter();
        throw new Error('The greeter did not open a window.');
      },
      closeGreeter,
      stats(): GuestDiagnostics {
        return {
          boot: { ...session.bootInfo },
          memoryMiB: vm.memoryMiB,
          stats: vm.stats(),
        };
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
