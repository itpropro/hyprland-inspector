import type { MemoryFs } from 'unkernel/web';
import { readPreviewSource, type ConfigSource } from './config';
import type { PreviewMessage } from './preview-events';
import { createPreviewEvents, preparePreviewSource, previewDefaultBindsLua, type createPreviewHardware } from './preview-source';

export function stageBrowserSource(
  liveFs: MemoryFs,
  mountPoint: string,
  runId: number,
  prelude: string,
  fifoPath: string,
  source?: ConfigSource,
) {
  const sourceConfig = source && readPreviewSource(source);
  if (source && sourceConfig?.format !== 'lua') throw new Error('Use distinct Lua config files with safe filenames.');
  const dir = `run-${runId}`;
  const home = `${mountPoint}/${dir}`;
  const configHome = `${home}/.config`;
  const hyprDir = `/${dir}/.config/hypr`;
  liveFs.mkdirp(hyprDir, { mode: 0o700 });
  const { script, files } = preparePreviewSource(home, sourceConfig, prelude, previewDefaultBindsLua(Boolean(sourceConfig)), fifoPath);
  for (const { name, text } of files) {
    if (name.includes('/')) {
      const parent = name.slice(0, name.lastIndexOf('/'));
      liveFs.mkdirp(`${hyprDir}/${parent}`, { mode: 0o700 });
    }
    liveFs.writeFile(`${hyprDir}/${name}`, text, { mode: 0o600 });
  }
  return { dir, home, configHome, log: fifoPath, script, hasSource: Boolean(sourceConfig) };
}

export function watchBrowserSource(
  staged: ReturnType<typeof stageBrowserSource>,
  hardware: ReturnType<typeof createPreviewHardware>,
  dispatch: (dispatcher: string) => Promise<boolean>,
  publish: (message: PreviewMessage) => void,
) {
  const events = createPreviewEvents(staged.home, hardware, dispatch, publish);
  const initialized = Promise.withResolvers<void>();
  const errorMessage = 'The guest config did not finish loading.';
  let stopStream: (() => void) | undefined;
  let stopped = false;

  function stop() {
    if (stopped) return;
    stopped = true;
    events.stop();
    stopStream?.();
    stopStream = undefined;
  }

  async function acceptChunk(chunk: Uint8Array) {
    if (stopped) return;
    const wasReady = events.ready;
    await events.acceptChunk(chunk);
    if (!wasReady && events.ready && !stopped) initialized.resolve();
  }

  return {
    note: events.note,
    acceptChunk,
    publishReport() {
      if (!stopped) events.publishReport(staged.hasSource);
    },
    attach(stopFn: () => void) {
      if (stopped) {
        stopFn();
        return;
      }
      stopStream = stopFn;
    },
    async waitReady(timeoutMs = 15_000) {
      if (events.ready) return;
      if (stopped) throw new Error(errorMessage);
      const timeout = setTimeout(() => initialized.reject(new Error(errorMessage)), timeoutMs);
      try {
        await initialized.promise;
      } catch (error) {
        stop();
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    },
    stop,
  };
}
