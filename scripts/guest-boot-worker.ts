type BootRange = {
  start: number;
  end: number;
  bytes?: Uint8Array;
  ready: PromiseWithResolvers<Uint8Array | undefined>;
};
type BootPack = [BootRange[], BootRange[]];
const inspectorBootPacks = new Map<string, Promise<BootPack | null>>();

async function loadInspectorBoot(url: URL, publish: (pack: BootPack) => void) {
  const abort = new AbortController();
  const idle = () => setTimeout(() => abort.abort(), 15_000);
  let timer = idle();
  const queue: BootRange[] = [];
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
    const reader = stream.getReader();
    try {
      let chunk = new Uint8Array();
      let offset = 0;
      // Both the index and the disk ranges can span decompressor chunks.
      async function receive(target: Uint8Array) {
        for (let written = 0; written < target.length;) {
          if (offset === chunk.length) {
            const next = await reader.read();
            if (next.done) throw new Error('Incomplete guest boot data');
            chunk = next.value;
            offset = 0;
          }
          const length = Math.min(target.length - written, chunk.length - offset);
          target.set(chunk.subarray(offset, offset + length), written);
          written += length;
          offset += length;
        }
      }

      const size = new Uint8Array(4);
      await receive(size);
      const count = new DataView(size.buffer).getUint32(0, true);
      if (!count || count > 65_536) throw new Error('Invalid guest boot header');
      const header = new Uint8Array(count * 12);
      await receive(header);
      const view = new DataView(header.buffer);
      const disks: BootPack = [[], []];
      for (let row = 0; row < header.length; row += 12) {
        const disk = disks[view.getUint32(row, true)];
        const start = view.getUint32(row + 4, true) * 4096;
        const length = view.getUint32(row + 8, true) * 4096;
        if (!disk || !length) throw new Error('Invalid guest boot range');
        const range: BootRange = { start, end: start + length, ready: Promise.withResolvers() };
        queue.push(range);
        disk.push(range);
      }
      for (const disk of disks) {
        disk.sort((a, b) => a.start - b.start);
        if (disk.some((range, index) => index > 0 && range.start < disk[index - 1]!.end)) {
          throw new Error('Guest boot ranges overlap');
        }
      }
      publish(disks);
      for (const range of queue) {
        const bytes = new Uint8Array(range.end - range.start);
        await receive(bytes);
        range.bytes = bytes;
        range.ready.resolve(bytes);
      }
      if (offset !== chunk.length || !(await reader.read()).done) throw new Error('Invalid guest boot length');
    } finally {
      await reader.cancel().catch(() => {});
    }
  } finally {
    clearTimeout(timer);
    for (const range of queue) range.ready.resolve(undefined);
  }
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
    const header = Promise.withResolvers<BootPack | null>();
    void loadInspectorBoot(url, header.resolve).catch(error => {
      console.warn('Reading the guest disk directly.', error);
      header.resolve(null);
    });
    pending = header.promise;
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
      else {
        if (offset + length > range.end) return;
        const slice = (bytes?: Uint8Array) => bytes?.subarray(offset - range.start, offset - range.start + length);
        return range.bytes ? slice(range.bytes) : range.ready.promise.then(slice);
      }
    }
  }

  return (offset: number, length: number) => ranges === undefined
    ? ready.then(() => read(offset, length))
    : read(offset, length);
}
