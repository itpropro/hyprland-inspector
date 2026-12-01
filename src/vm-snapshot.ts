import type { KernelSnapshot } from 'unkernel/web';

const snapshotDirName = 'hyprland-inspector-snapshots';
const snapshotFormatVersion = 1;

export interface BootSnapshotInfo {
  mode: 'cold' | 'snapshot';
  bootMs: number;
  snapshotBytes?: number;
  snapshotState: 'unsupported' | 'saving' | 'cached' | 'none';
}

export function extractKernelHash(kernelFilename: string): string {
  return /kernel-(?:smp|up)-([a-f0-9]{16,64})\.wasm\.gz$/.exec(kernelFilename)?.[1]?.slice(0, 16)
    ?? kernelFilename.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16);
}

export function bootSnapshotKey(erofsHash: string, kernelFilename: string, cpus: number, memoryMiB: number): string {
  return `v${snapshotFormatVersion}-${erofsHash.slice(0, 16)}-${extractKernelHash(kernelFilename)}-${cpus}c-${memoryMiB}m.snap.gz`;
}

export function supportsOpfsSnapshots(): boolean {
  return typeof navigator !== 'undefined'
    && typeof navigator.storage?.getDirectory === 'function'
    && typeof CompressionStream === 'function'
    && typeof DecompressionStream === 'function';
}

async function openSnapshotDir(create: boolean): Promise<FileSystemDirectoryHandle | undefined> {
  if (!supportsOpfsSnapshots()) return undefined;
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(snapshotDirName, { create });
  } catch {
    return undefined;
  }
}

async function listDirectoryNames(dir: FileSystemDirectoryHandle): Promise<string[]> {
  const names: string[] = [];
  if ('keys' in dir && typeof dir.keys === 'function') {
    for await (const name of (dir.keys as () => AsyncIterable<string>)()) names.push(name);
  }
  return names;
}

export async function loadBootSnapshot(
  key: string,
  decodeSnapshot: (bytes: Uint8Array) => KernelSnapshot,
): Promise<{ snapshot: KernelSnapshot; compressedBytes: number } | undefined> {
  const dir = await openSnapshotDir(false);
  if (!dir) return undefined;
  try {
    const handle = await dir.getFileHandle(key);
    const file = await handle.getFile();
    if (!file.size) return undefined;
    const raw = new Uint8Array(await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    return { snapshot: decodeSnapshot(raw), compressedBytes: file.size };
  } catch {
    await dir.removeEntry(key).catch(() => {});
    return undefined;
  }
}

export async function saveBootSnapshot(key: string, encoded: Uint8Array): Promise<number | undefined> {
  const dir = await openSnapshotDir(true);
  if (!dir) return undefined;
  try {
    const gzBytes = new Uint8Array(
      await new Response(new Blob([new Uint8Array(encoded)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(),
    );
    const handle = await dir.getFileHandle(key, { create: true });
    const writable = await handle.createWritable();
    try {
      await writable.write(gzBytes);
      await writable.close();
    } catch (error) {
      await writable.abort().catch(() => {});
      throw error;
    }
    for (const name of await listDirectoryNames(dir)) {
      if (name !== key && name.endsWith('.snap.gz')) {
        await dir.removeEntry(name).catch(() => {});
      }
    }
    return gzBytes.byteLength;
  } catch {
    return undefined;
  }
}

export async function clearBootSnapshots(): Promise<void> {
  const dir = await openSnapshotDir(false);
  if (!dir) return;
  for (const name of await listDirectoryNames(dir)) {
    await dir.removeEntry(name).catch(() => {});
  }
}
