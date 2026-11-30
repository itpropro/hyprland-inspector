async page => {
  const url = page.url();
  await page.goto('about:blank');
  const blocks = [new Map(), new Map()];
  let imageVersion;
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const mobile = viewport.width < 500;
    const context = await page.context().browser().newContext({ viewport, isMobile: mobile, hasTouch: mobile });
    try {
      const tab = await context.newPage();
      let order = 0;
      tab.on('console', message => {
        const text = message.text();
        if (!text.startsWith('INSPECTOR_BOOT_READ:')) return;
        const [diskUrl, offset, length] = JSON.parse(text.slice('INSPECTOR_BOOT_READ:'.length));
        const match = /\/guest\/([a-f0-9]{64})\/(debian\.erofs|inspector\.ext4)$/.exec(new URL(diskUrl).pathname);
        if (!match) return;
        imageVersion = match[1];
        const disk = blocks[match[2] === 'debian.erofs' ? 0 : 1];
        for (let i = Math.floor(offset / 4096); i < Math.ceil((offset + length) / 4096); i++) {
          if (order < (disk.get(i) ?? Infinity)) disk.set(i, order);
        }
        order++;
      });
      await tab.goto(url, { waitUntil: 'domcontentloaded' });
      await tab.waitForFunction(() => document.querySelector('#boot-console')?.hidden
        && document.querySelector('#session-status')?.textContent === 'Hyprland session running', undefined, { timeout: 60_000 });
      // Include the disk reads needed to paint the default wallpaper.
      await tab.waitForFunction(() => {
        const canvas = document.querySelector('#native-desktop canvas');
        const ctx = canvas?.getContext('2d');
        if (!ctx) return false;
        const [r, g, b] = ctx.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
        return Math.max(r, g, b) > 50;
      }, undefined, { polling: 100, timeout: 30_000 });
    } finally {
      await context.close();
    }
  }

  if (!imageVersion || blocks.some(disk => disk.size === 0)) throw new Error('No guest disk trace. Build with INSPECTOR_TRACE_BOOT=1.');
  const ranges = blocks.flatMap((disk, index) => {
    const entries = [];
    for (const block of [...disk.keys()].sort((a, b) => a - b)) {
      const order = disk.get(block);
      const previous = entries.at(-1);
      if (previous && previous.start + previous.count === block) {
        previous.count++;
        previous.order = Math.min(previous.order, order);
      } else {
        entries.push({ disk: index, start: block, count: 1, order });
      }
    }
    return entries;
  });
  ranges.sort((a, b) => a.order - b.order);
  return { imageVersion, ranges: ranges.map(({ disk, start, count }) => [disk, start, count]) };
}
