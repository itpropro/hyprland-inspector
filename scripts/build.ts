import { constants } from 'node:fs';
import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadKernelModule } from 'unkernel/node';

const root = new URL('../', import.meta.url);
const output = process.env.INSPECTOR_BUILD_DIR
  ? pathToFileURL(resolve(process.env.INSPECTOR_BUILD_DIR) + '/')
  : new URL('dist/', root);
const guest = new URL('guest/', output);
const sdk = new URL('unkernel/', output);
const sdkSource = new URL('../node_modules/unkernel/', import.meta.url);

function stripWasmSections(wasm: Uint8Array, drop: ReadonlySet<string>): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [wasm.subarray(0, 8)];
  let off = 8;
  while (off < wasm.length) {
    const start = off;
    const id = wasm[off++]!;
    let len = 0;
    let shift = 0;
    while (true) {
      const b = wasm[off++]!;
      len |= (b & 0x7f) << shift;
      if (!(b & 0x80)) break;
      shift += 7;
    }
    const end = off + len;
    let name = '';
    if (id === 0) {
      let nlen = 0;
      let nshift = 0;
      let p = off;
      while (true) {
        const b = wasm[p++]!;
        nlen |= (b & 0x7f) << nshift;
        if (!(b & 0x80)) break;
        nshift += 7;
      }
      name = new TextDecoder().decode(wasm.subarray(p, p + nlen));
    }
    if (!drop.has(name)) parts.push(wasm.subarray(start, end));
    off = end;
  }
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  return out;
}

async function deriveSmpKernel(rawWasm: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  let captured: Uint8Array<ArrayBuffer> | undefined;
  const original = WebAssembly.compile;
  type CompileArg = Parameters<typeof WebAssembly.compile>[0];
  WebAssembly.compile = (bytes: CompileArg) => {
    const view = bytes instanceof Uint8Array
      ? bytes
      : ArrayBuffer.isView(bytes)
        ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        : new Uint8Array(bytes);
    const copy = new Uint8Array(new ArrayBuffer(view.byteLength));
    copy.set(view);
    captured = copy;
    return original.call(WebAssembly, bytes);
  };
  try {
    await loadKernelModule(rawWasm, { smp: true });
  } finally {
    WebAssembly.compile = original;
  }
  if (!captured) throw new Error('Could not derive pre-patched SMP kernel from unkernel.wasm.');
  return captured;
}

async function writeWithGzip(target: URL, content: Uint8Array<ArrayBuffer> | string) {
  const bytes: Uint8Array<ArrayBuffer> = typeof content === 'string'
    ? new Uint8Array(new TextEncoder().encode(content))
    : content;
  await Promise.all([
    Bun.write(target, bytes),
    Bun.write(new URL(target.href + '.gz'), Bun.gzipSync(bytes, { level: 9 })),
  ]);
}

async function hashFileStream(fileUrl: URL): Promise<string> {
  const hasher = new Bun.CryptoHasher('sha256');
  for await (const chunk of Bun.file(fileUrl).stream()) hasher.update(chunk);
  return hasher.digest('hex');
}

const erofsSource = new URL('guest-images/inspector.erofs', root);
if (!await Bun.file(erofsSource).exists()) {
  throw new Error('Run bun run build:guest to prepare guest-images/inspector.erofs.');
}

await mkdir(sdk, { recursive: true });
await mkdir(guest, { recursive: true });

const erofsHash = await hashFileStream(erofsSource);
const erofsDir = new URL(`${erofsHash}/`, guest);
const erofsTarget = new URL('inspector.erofs', erofsDir);
await mkdir(erofsDir, { recursive: true });
if (!await Bun.file(erofsTarget).exists()) {
  await copyFile(erofsSource, erofsTarget, constants.COPYFILE_FICLONE);
}
// Remove stale guest image hashes from previous builds.
for (const entry of await readdir(guest)) {
  if (/^[a-f0-9]{64}$/.test(entry) && entry !== erofsHash) {
    await rm(new URL(entry, guest), { recursive: true, force: true });
  }
}

const rawWasm = await Bun.file(new URL('dist/unkernel.wasm', sdkSource)).bytes();
const smpRaw = stripWasmSections(await deriveSmpKernel(rawWasm), new Set(['name', 'producers', 'unkernel.datadisk']));
const upRaw = stripWasmSections(rawWasm, new Set(['name', 'producers', 'unkernel.datadisk', 'unkernel.kernel.smp.kwpatch']));
const kernelSmpGz = Bun.gzipSync(smpRaw, { level: 9 });
const kernelUpGz = Bun.gzipSync(upRaw, { level: 9 });
const kernelSmpName = `kernel-smp-${Bun.CryptoHasher.hash('sha256', kernelSmpGz, 'hex')}.wasm.gz`;
const kernelUpName = `kernel-up-${Bun.CryptoHasher.hash('sha256', kernelUpGz, 'hex')}.wasm.gz`;

let waybarPath = '';
let waybarHash = '';
const waybarFile = Bun.file(new URL('guest-images/status-bars/waybar.tar.gz', root));
if (await waybarFile.exists()) {
  const bytes = await waybarFile.bytes();
  waybarHash = Bun.CryptoHasher.hash('sha256', bytes, 'hex');
  waybarPath = `guest/waybar/${waybarHash}/waybar.tar.gz`;
  await Bun.write(new URL(waybarPath, output), bytes);
  const waybarRoot = new URL('waybar/', guest);
  for (const entry of await readdir(waybarRoot)) {
    if (/^[a-f0-9]{64}$/.test(entry) && entry !== waybarHash) {
      await rm(new URL(entry, waybarRoot), { recursive: true, force: true });
    }
  }
}

const preludeBytes = await Bun.file(new URL('src/preview-config.lua', root)).bytes();
const preludeHash = Bun.CryptoHasher.hash('sha256', preludeBytes, 'hex').slice(0, 16);
const preludePath = `guest/preview-config.${preludeHash}.lua`;

const cssBytes = await Bun.file(new URL('src/style.css', root)).bytes();
const cssHash = Bun.CryptoHasher.hash('sha256', cssBytes, 'hex').slice(0, 16);
const cssName = `style.${cssHash}.css`;

const result = await Bun.build({
  entrypoints: [fileURLToPath(new URL('src/main.ts', root))],
  minify: true,
  target: 'browser',
  external: ['unkernel/web'],
  define: {
    GUEST_IMAGE_VERSION: JSON.stringify(erofsHash),
    GUEST_WAYBAR_ASSET: JSON.stringify(waybarPath),
    GUEST_KERNEL_SMP: JSON.stringify(kernelSmpName),
    GUEST_KERNEL_UP: JSON.stringify(kernelUpName),
    GUEST_PRELUDE_PATH: JSON.stringify('./' + preludePath),
  },
});
if (!result.success || result.logs.some(({ level }) => level === 'warning')) {
  throw new AggregateError(result.logs, 'Browser build failed');
}

const mainBytes = new Uint8Array(await result.outputs[0]!.arrayBuffer());
const mainHash = Bun.CryptoHasher.hash('sha256', mainBytes, 'hex').slice(0, 16);
const mainName = `main.${mainHash}.js`;

const sdkFiles = ['web.mjs', '_chunks/core.mjs', 'virgl.mjs', 'virgl.wasm'] as const;
const sdkEntries = await Promise.all(sdkFiles.map(async name => ({
  name,
  bytes: await Bun.file(new URL('dist/' + name, sdkSource)).bytes(),
})));
const sdkHasher = new Bun.CryptoHasher('sha256');
for (const { name, bytes } of sdkEntries) {
  sdkHasher.update(name);
  sdkHasher.update('\0');
  sdkHasher.update(bytes);
}
const sdkHash = sdkHasher.digest('hex').slice(0, 16);
const sdkVersionDir = new URL(`${sdkHash}/`, sdk);
await mkdir(new URL('_chunks/', sdkVersionDir), { recursive: true });

const rawHtml = await Bun.file(new URL('src/index.html', root)).text();
const preloads = [
  `<link rel="modulepreload" href="./unkernel/${sdkHash}/web.mjs">`,
  `<link rel="modulepreload" href="./unkernel/${sdkHash}/_chunks/core.mjs">`,
  `<link rel="modulepreload" href="./unkernel/${sdkHash}/virgl.mjs">`,
  `<link rel="preload" href="./unkernel/${sdkHash}/virgl.wasm" as="fetch" crossorigin>`,
].join('\n  ');
const html = rawHtml
  .replace('./unkernel/web.mjs', `./unkernel/${sdkHash}/web.mjs`)
  .replace('./style.css', `./${cssName}`)
  .replace('./main.js', `./${mainName}`)
  .replace('</head>', `  ${preloads}\n</head>`);

// Remove stale hashed bundles from dist root & guest/.
for (const entry of await readdir(output)) {
  if (/^(?:main|style)\.[a-f0-9]{16}\.(?:js|css)(?:\.gz)?$/.test(entry)
    && !entry.startsWith(mainName) && !entry.startsWith(cssName)) {
    await rm(new URL(entry, output), { force: true });
  }
}
for (const entry of await readdir(guest)) {
  if (/^preview-config\.[a-f0-9]{16}\.lua(?:\.gz)?$/.test(entry) && !entry.startsWith(`preview-config.${preludeHash}.lua`)) {
    await rm(new URL(entry, guest), { force: true });
  }
}
for (const entry of await readdir(sdk)) {
  if (/^kernel-(?:smp|up)-[a-f0-9]{64}\.wasm\.gz$/.test(entry) && entry !== kernelSmpName && entry !== kernelUpName) {
    await rm(new URL(entry, sdk), { force: true });
  } else if ((/^[a-f0-9]{16}$/.test(entry) && entry !== sdkHash)
    || /^(?:_chunks|web\.mjs(?:\.gz)?|virgl\.(?:mjs|wasm)(?:\.gz)?)$/.test(entry)) {
    await rm(new URL(entry, sdk), { recursive: true, force: true });
  }
}

const noticeFiles = [
  new URL('LICENSE', sdkSource),
  new URL('LICENSE-MIT', sdkSource),
  new URL('THIRD-PARTY.md', sdkSource),
  new URL('./LICENSE', import.meta.resolve('luaparse/package.json')),
  new URL('./LICENSE', import.meta.resolve('smol-toml/package.json')),
];
const notices = (await Promise.all(noticeFiles.map(file => Bun.file(file).text()))).join('\n\n');

const manifestBytes = await Bun.file(new URL('src/manifest.webmanifest', root)).bytes();
const iconBytes = await Bun.file(new URL('src/icon.svg', root)).bytes();
const coiSwBytes = await Bun.file(new URL('src/coi-sw.js', root)).bytes();

await Promise.all([
  writeWithGzip(new URL('index.html', output), html),
  writeWithGzip(new URL(mainName, output), mainBytes),
  writeWithGzip(new URL(cssName, output), cssBytes),
  writeWithGzip(new URL(preludePath, output), preludeBytes),
  writeWithGzip(new URL('manifest.webmanifest', output), manifestBytes),
  writeWithGzip(new URL('icon.svg', output), iconBytes),
  writeWithGzip(new URL('coi-sw.js', output), coiSwBytes),
  writeWithGzip(new URL('THIRD-PARTY-NOTICES.txt', output), notices),
  Bun.write(new URL('.nojekyll', output), ''),
  Bun.write(new URL(kernelSmpName, sdk), kernelSmpGz),
  Bun.write(new URL(kernelUpName, sdk), kernelUpGz),
  ...sdkEntries.map(({ name, bytes }) => writeWithGzip(new URL(name, sdkVersionDir), bytes)),
]);
