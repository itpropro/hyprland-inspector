async page => {
  const url = page.url();
  await page.goto('about:blank');
  const blocks = [new Set(), new Set()];
  let imageVersion;
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const mobile = viewport.width < 500;
    const context = await page.context().browser().newContext({ viewport, isMobile: mobile, hasTouch: mobile });
    try {
      const tab = await context.newPage();
      tab.on('console', message => {
        const text = message.text();
        if (!text.startsWith('INSPECTOR_BOOT_READ:')) return;
        const [diskUrl, offset, length] = JSON.parse(text.slice('INSPECTOR_BOOT_READ:'.length));
        const match = /\/guest\/([a-f0-9]{64})\/(debian\.erofs|inspector\.ext4)$/.exec(new URL(diskUrl).pathname);
        if (!match) return;
        imageVersion = match[1];
        const disk = blocks[match[2] === 'debian.erofs' ? 0 : 1];
        for (let i = Math.floor(offset / 4096); i < Math.ceil((offset + length) / 4096); i++) disk.add(i);
      });
      await tab.goto(url, { waitUntil: 'domcontentloaded' });
      await tab.waitForFunction(() => document.querySelector('#boot-console')?.hidden
        && document.querySelector('#session-status')?.textContent === 'Hyprland session running', undefined, { timeout: 60_000 });
    } finally {
      await context.close();
    }
  }

  if (!imageVersion || blocks.some(disk => disk.size === 0)) throw new Error('No guest disk trace. Build with INSPECTOR_TRACE_BOOT=1.');
  const ranges = blocks.map(disk => {
    const entries = [];
    for (const block of [...disk].sort((a, b) => a - b)) {
      const previous = entries.at(-1);
      if (previous && previous[0] + previous[1] === block) previous[1]++;
      else entries.push([block, 1]);
    }
    return entries;
  });
  return { imageVersion, ranges };
}
