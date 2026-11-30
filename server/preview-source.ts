import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ConfigSource } from '../src/config';
import type { PreviewMessage } from '../src/preview-events';
import { createPreviewEvents, preparePreviewSource } from '../src/preview-source';
import { hyprctl } from './current';
import type { createHardware } from './hardware';

export { safeLockStyle } from '../src/preview-source';

export async function stageSource(runtime: string, source: ConfigSource) {
  const home = await mkdtemp(join(runtime, 'source-'));
  const configHome = join(home, '.config');
  const hypr = join(configHome, 'hypr');
  try {
    const prelude = await readFile(join(import.meta.dir, 'preview-config.lua'), 'utf8');
    const { log, script, files } = preparePreviewSource(home, source, prelude);
    await mkdir(hypr, { recursive: true, mode: 0o700 });
    await Promise.all(files.map(file => writeFile(join(hypr, file.name), file.text, { flag: 'wx', mode: 0o600 })));
    await writeFile(log, '', { mode: 0o600 });
    return { home, configHome, log, script };
  } catch (error) {
    await rm(home, { recursive: true, force: true });
    throw error;
  }
}

export function watchSource(log: string, hardware: ReturnType<typeof createHardware>,
  env: NodeJS.ProcessEnv, publish: (message: PreviewMessage) => void) {
  const events = createPreviewEvents(dirname(log), hardware,
    async dispatcher => await hyprctl(['dispatch', dispatcher], env) === 'ok', publish);
  let offset = 0;
  let stopped = false;
  let pending = false;
  let interval: ReturnType<typeof setInterval> | undefined;

  async function drain() {
    if (pending || stopped) return;
    pending = true;
    try {
      const file = Bun.file(log);
      const end = file.size;
      if (end <= offset) return;
      const buffer = await file.slice(offset, end).arrayBuffer();
      offset += buffer.byteLength;
      await events.acceptChunk(new Uint8Array(buffer));
    } finally {
      pending = false;
    }
  }

  return {
    async start() {
      await drain();
      if (!events.ready) throw new Error('The guarded Lua entry did not finish. The uploaded config was not activated.');
      events.publishReport();
      interval = setInterval(() => { void drain().catch(() => {}); }, 80);
    },
    note: events.note,
    stop() {
      stopped = true;
      events.stop();
      clearInterval(interval);
    },
  };
}
