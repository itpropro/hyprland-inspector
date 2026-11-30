import { constants } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import profile from './guest-boot-profile.json';

const guestImages = ['debian.erofs', 'inspector.ext4'];
const blockSize = 4096;
const rangeWords = 3;

async function guestImageVersion(images: URL[]) {
  const version = new Bun.CryptoHasher('sha256');
  for (const image of images) {
    const file = Bun.file(image);
    const hash = new Bun.CryptoHasher('sha256');
    for await (const chunk of file.stream()) hash.update(chunk);
    version.update(hash.digest('hex'));
  }
  return version.digest('hex');
}

async function buildGuestBoot(images: URL[], version: string) {
  if (version !== profile.imageVersion) return undefined;

  const ranges = profile.ranges.flatMap((entries, disk) => entries.map(([start, count]) => {
    if (start === undefined || count === undefined || !Number.isSafeInteger(start) || !Number.isSafeInteger(count)
      || start < 0 || count < 1) throw new Error('Invalid guest boot range');
    return { disk, start, count };
  }));
  const headerBytes = (1 + rangeWords * ranges.length) * 4;
  const size = ranges.reduce((total, range) => total + range.count * blockSize, headerBytes);
  const bytes = Buffer.alloc(size);
  bytes.writeUInt32LE(ranges.length, 0);
  let offset = headerBytes;
  let row = 4;
  for (const [disk, image] of images.entries()) {
    const file = await open(image, 'r');
    try {
      let previousEnd = 0;
      for (const range of ranges.filter(entry => entry.disk === disk)) {
        const start = range.start * blockSize;
        const length = range.count * blockSize;
        if (start < previousEnd) throw new Error('Guest boot ranges overlap');
        previousEnd = start + length;
        bytes.writeUInt32LE(disk, row);
        bytes.writeUInt32LE(range.start, row + 4);
        bytes.writeUInt32LE(range.count, row + 8);
        const { bytesRead } = await file.read(bytes, offset, length, start);
        if (bytesRead !== length) throw new Error('Guest boot range exceeds the disk image');
        row += rangeWords * 4;
        offset += length;
      }
    } finally {
      await file.close();
    }
  }
  const data = Bun.gzipSync(bytes, { level: 4 });
  const hash = Bun.CryptoHasher.hash('sha256', data, 'hex');
  return { data, name: `boot-${hash}.gz` };
}

export async function prepareGuestImages(source: URL, output: URL, trace: boolean) {
  await mkdir(output, { recursive: true });
  const temp = await mkdtemp(join(fileURLToPath(output), '.images-'));
  const stage = pathToFileURL(temp + '/');
  try {
    const images = guestImages.map(name => new URL(name, stage));
    for (const [index, name] of guestImages.entries()) {
      const input = new URL(name, source);
      if (!await Bun.file(input).exists()) throw new Error('Run bun run build:guest to prepare browser Linux images.');
      await copyFile(input, images[index]!, constants.COPYFILE_FICLONE);
    }
    const version = await guestImageVersion(images);
    const boot = trace ? undefined : await buildGuestBoot(images, version);
    if (boot) await Bun.write(new URL(boot.name, stage), boot.data);
    await chmod(temp, 0o755);
    const target = new URL(version + '/', output);
    try {
      await rename(stage, target);
    } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error)
        || (error.code !== 'EEXIST' && error.code !== 'ENOTEMPTY')) throw error;
      if (boot) {
        const pack = new URL(boot.name, target);
        if (!await Bun.file(pack).exists()) await rename(new URL(boot.name, stage), pack);
      }
    }
    return { version, boot: boot?.name };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

function replaceOnce(source: string, anchor: string, replacement: string) {
  if (source.split(anchor).length !== 2) {
    throw new Error('The unkernel disk worker changed. Update the guest boot integration.');
  }
  return source.replace(anchor, () => replacement);
}

export async function guestWorker(source: string, compressedBoot: boolean, trace: boolean) {
  const read = 'read(e,t){this.#e++;';
  if (trace) {
    return replaceOnce(source, read, 'read(e,t){console.debug(`INSPECTOR_BOOT_READ:`+JSON.stringify([this.url,e,t]));this.#e++;');
  }
  if (!compressedBoot) return source;

  // The pinned SDK accepts HTTP disk specs in workers, with no public read hook.
  const worker = await Bun.file(new URL('./guest-boot-worker.ts', import.meta.url)).text();
  const code = new Bun.Transpiler({ loader: 'ts' }).transformSync(worker);
  const inlineWorker = 'function inlineWorkerUrl(code) {';
  const openDisk = 'readAhead:i=4194304,strict:a=!1,prefetch:o,background:s,log:c}={}){';
  const diskInit = 'p.header=g(f,p.size);';
  source = replaceOnce(source, inlineWorker, `${inlineWorker}\ncode = ${JSON.stringify(code)} + code;`);
  source = replaceOnce(source, openDisk, `${openDisk}const bootRead=inspectorBootReader(t);if(bootRead){o=false;s=false}`);
  source = replaceOnce(source, diskInit, `${diskInit}p.inspectorBootRead=bootRead;`);
  return replaceOnce(source, read,
    'read(e,t){const boot=this.inspectorBootRead?.(e,t);return boot instanceof Promise?boot.then(n=>n??this.readFromDisk(e,t)):boot??this.readFromDisk(e,t)}readFromDisk(e,t){this.#e++;');
}
