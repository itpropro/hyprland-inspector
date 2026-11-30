import { copyFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { guestWorker, prepareGuestImages } from './guest-boot';
import { statusBarIds, type StatusBarId } from '../src/status-bars';

const root = new URL('../', import.meta.url);
const output = process.env.INSPECTOR_BUILD_DIR
  ? pathToFileURL(resolve(process.env.INSPECTOR_BUILD_DIR) + '/')
  : new URL('dist/', root);
const guest = new URL('guest/', output);
const sdk = new URL('unkernel/', output);
const sdkSource = new URL('../node_modules/unkernel/', import.meta.url);
const trace = process.env.INSPECTOR_TRACE_BOOT === '1';
const images = await prepareGuestImages(new URL('guest-images/', root), guest, trace);
const worker = await guestWorker(await Bun.file(new URL('dist/web.mjs', sdkSource)).text(), Boolean(images.boot), trace);
await mkdir(new URL('_chunks/', sdk), { recursive: true });
const kernel = Bun.gzipSync(await Bun.file(new URL('dist/unkernel.wasm', sdkSource)).bytes(), { level: 9 });
const kernelName = `kernel-${Bun.CryptoHasher.hash('sha256', kernel, 'hex')}.wasm.gz`;

const bars: Partial<Record<StatusBarId, string>> = {};
for (const id of statusBarIds) {
  const file = Bun.file(new URL(`guest-images/status-bars/${id}.tar.gz`, root));
  if (!await file.exists()) continue;
  const bytes = await file.arrayBuffer();
  const hash = Bun.CryptoHasher.hash('sha256', bytes, 'hex');
  const path = `guest/status-bars/${hash}/${id}.tar.gz`;
  await Bun.write(new URL(path, output), bytes);
  bars[id] = path;
}

const result = await Bun.build({
  entrypoints: [fileURLToPath(new URL('src/main.ts', root))],
  minify: true,
  target: 'browser',
  external: ['unkernel/web'],
  define: {
    GUEST_IMAGE_VERSION: JSON.stringify(images.version),
    GUEST_STATUS_BAR_ASSETS: JSON.stringify(bars),
    GUEST_BOOT_PACK: JSON.stringify(images.boot ?? ''),
    GUEST_KERNEL: JSON.stringify(kernelName),
  },
});
if (!result.success || result.logs.some(({ level }) => level === 'warning')) {
  throw new AggregateError(result.logs, 'Browser build failed');
}

await Promise.all([
  ...result.outputs.map((artifact) => Bun.write(new URL(artifact.path, output), artifact)),
  ...['index.html', 'style.css', 'wallpaper.jpg'].map(name => copyFile(new URL('src/' + name, root), new URL(name, output))),
  ...['_chunks/core.mjs', 'virgl.mjs', 'virgl.wasm'].map(name =>
    copyFile(new URL('dist/' + name, sdkSource), new URL(name, sdk))),
  Bun.write(new URL(kernelName, sdk), kernel),
  Bun.write(new URL('web.mjs', sdk), worker),
  copyFile(new URL('server/preview-config.lua', root), new URL('preview-config.lua', guest)),
]);

const noticeFiles = [new URL('LICENSE', sdkSource), new URL('LICENSE-MIT', sdkSource),
  new URL('THIRD-PARTY.md', sdkSource), new URL('./LICENSE', import.meta.resolve('luaparse/package.json'))];
const notices = await Promise.all(noticeFiles.map(file => Bun.file(file).text()));
await Bun.write(new URL('THIRD-PARTY-NOTICES.txt', output), notices.join('\n\n'));
