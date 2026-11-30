import { readPreviewSource, type ConfigSource } from './config';
import type { PreviewMessage } from './preview-events';
import { createPreviewEvents, preparePreviewSource, previewDefaultBindsLua, type createPreviewHardware } from './preview-source';

export interface BrowserPreviewSourceIo {
  write(path: string, text: string | Uint8Array): Promise<void>;
  exec(file: string, args: string[], options?: { input?: string | Uint8Array; env?: Record<string, string> }):
    Promise<{ stdout: string; stderr: string; exitCode: number | null }>;
}

export async function stageBrowserSource(io: BrowserPreviewSourceIo, prelude: string, source?: ConfigSource) {
  const sourceConfig = source && readPreviewSource(source);
  if (source && sourceConfig?.format !== 'lua') throw new Error('Use distinct Lua config files with safe filenames.');
  const home = '/home/user/.inspector/source';
  const configHome = home + '/.config';
  const hypr = configHome + '/hypr';
  const { log, script, files } = preparePreviewSource(home, sourceConfig, prelude, previewDefaultBindsLua(Boolean(sourceConfig)));

  for (const [file, args] of [['rm', ['-rf', '--', home]], ['mkdir', ['-p', '-m', '0700', '--', hypr]]] as const) {
    const result = await io.exec(file, [...args]);
    if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'Could not initialize the guest config directory.');
  }
  for (const { name, text } of files) await io.write(hypr + '/' + name, text);
  await io.write(log, '');
  return { home, configHome, log, script, hasSource: Boolean(sourceConfig) };
}

interface GuestLog {
  stdout: ReadableStream<Uint8Array>;
  stop(): void;
}

export function watchBrowserSource(
  staged: Awaited<ReturnType<typeof stageBrowserSource>>,
  hardware: ReturnType<typeof createPreviewHardware>,
  dispatch: (dispatcher: string) => Promise<boolean>,
  publish: (message: PreviewMessage) => void,
) {
  const events = createPreviewEvents(staged.home, hardware, dispatch, publish);
  const initialized = Promise.withResolvers<void>();
  const errorMessage = 'The guest config did not finish loading.';
  let log: GuestLog | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let stopped = false;

  function stop() {
    if (stopped) return;
    stopped = true;
    events.stop();
    void reader?.cancel().catch(() => {});
    log?.stop();
  }

  async function readLog(stream: ReadableStream<Uint8Array>) {
    const input = stream.getReader();
    reader = input;
    try {
      while (!stopped) {
        const chunk = await input.read();
        if (chunk.done) break;
        const wasReady = events.ready;
        await events.acceptChunk(chunk.value);
        if (!wasReady && events.ready && !stopped) {
          events.publishReport(staged.hasSource);
          initialized.resolve();
        }
      }
      initialized.reject(new Error(errorMessage));
    } catch (error) {
      initialized.reject(error);
    } finally {
      input.releaseLock();
      reader = undefined;
    }
  }

  return {
    note: events.note,
    async start(follow: (path: string) => Promise<GuestLog>) {
      if (stopped) throw new Error(errorMessage);
      log = await follow(staged.log);
      if (stopped) {
        log.stop();
        throw new Error(errorMessage);
      }
      const timeout = setTimeout(() => initialized.reject(new Error(errorMessage)), 5000);
      void readLog(log.stdout);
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
