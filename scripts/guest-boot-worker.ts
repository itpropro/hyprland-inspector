type BootRange = { start: number; end: number; bytes: Uint8Array };
type BootPack = [BootRange[], BootRange[]];
const inspectorBootPacks = new Map<string, Promise<BootPack | null>>();

async function loadInspectorBoot(url: URL): Promise<BootPack> {
  const abort = new AbortController();
  const idle = () => setTimeout(() => abort.abort(), 15_000);
  let timer = idle();
  let buffer: ArrayBuffer;
  try {
    const response = await fetch(url, { signal: abort.signal });
    if (!response.ok || !response.body) throw new Error('Guest boot data is unavailable');
    const stream = response.body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, NodeJS.BufferSource>({
      transform(chunk, controller) {
        clearTimeout(timer);
        timer = idle();
        controller.enqueue(chunk);
      },
    })).pipeThrough(new DecompressionStream('gzip'));
    buffer = await new Response(stream).arrayBuffer();
  } finally {
    clearTimeout(timer);
  }
  const view = new DataView(buffer);
  const count = view.getUint32(0, true);
  let offset = 4 + count * 12;
  if (offset > buffer.byteLength) throw new Error('Invalid guest boot header');
  const disks: BootPack = [[], []];
  for (let row = 4; row <= count * 12; row += 12) {
    const disk = disks[view.getUint32(row, true)];
    const start = view.getUint32(row + 4, true) * 4096;
    const length = view.getUint32(row + 8, true) * 4096;
    if (!disk || !length || offset + length > buffer.byteLength || start < (disk.at(-1)?.end ?? 0)) {
      throw new Error('Invalid guest boot range');
    }
    disk.push({ start, end: start + length, bytes: new Uint8Array(buffer, offset, length) });
    offset += length;
  }
  if (offset !== buffer.byteLength) throw new Error('Invalid guest boot length');
  return disks;
}

function inspectorBootReader(diskUrl: string) {
  const disk = new URL(diskUrl);
  const name = disk.pathname.split('/').at(-1);
  const index = name === 'debian.erofs' ? 0 : name === 'inspector.ext4' ? 1 : undefined;
  const pack = disk.searchParams.get('boot');
  if (index === undefined || !pack || !/^boot-[a-f0-9]{64}\.gz$/.test(pack)) return;

  const url = new URL(pack, disk);
  let pending = inspectorBootPacks.get(url.href);
  if (!pending) {
    pending = loadInspectorBoot(url).catch(error => {
      console.warn('Reading the guest disk directly.', error);
      return null;
    });
    inspectorBootPacks.set(url.href, pending);
  }
  let ranges: BootRange[] | null | undefined;
  const ready = pending.then(value => { ranges = value?.[index] ?? null; });

  function read(offset: number, length: number) {
    if (!ranges) return;
    let low = 0;
    let high = ranges.length - 1;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      const range = ranges[mid]!;
      if (offset < range.start) high = mid - 1;
      else if (offset >= range.end) low = mid + 1;
      else if (offset + length <= range.end) return range.bytes.subarray(offset - range.start, offset - range.start + length);
      else return;
    }
  }

  return (offset: number, length: number) => ranges === undefined
    ? ready.then(() => read(offset, length))
    : read(offset, length);
}
