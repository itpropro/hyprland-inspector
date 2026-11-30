import { copyFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  bundledBoot, createImageFromKwsparse, createKernel, directBackend, fetchDistro, openDisk,
} from 'unkernel/node';

const [scratch, tuigreet] = process.argv.slice(2);
const base = join(scratch, 'debian.erofs');
const data = join(scratch, 'inspector.ext4');
await copyFile(await fetchDistro('debian', { cacheDir: join(scratch, 'cache') }), base);
const kernel = await WebAssembly.compile(await readFile(new URL(import.meta.resolve('unkernel/unkernel.wasm'))));
const template = bundledBoot(kernel).datadisk;
if (!template) throw new Error('The unkernel package has no data-disk template.');
await createImageFromKwsparse(data, template);
const vm = await createKernel({
  distro: base,
  disks: [await openDisk(data)],
  memoryMiB: 1536,
  net: directBackend(),
});

const runtime = '/home/user/.inspector';
async function run(file, args, options) {
  const result = await vm.exec(file, args, options);
  if (result.exitCode !== 0) throw new Error(`${file}: ${result.stderr || result.stdout}`);
  return result.stdout;
}
function write(path, input, user = 'user') {
  return run('sh', ['-ec', 'cat > "$1"', 'write', path], { input, user });
}

try {
  await write('/etc/apt/sources.list.d/inspector.list', 'deb https://deb.debian.org/debian sid main\n', 'root');
  await write('/usr/sbin/policy-rc.d', '#!/bin/sh\nexit 101\n', 'root');
  await run('chmod', ['+x', '/usr/sbin/policy-rc.d'], { user: 'root' });
  const install = await vm.spawn('sh', ['-ec', [
    'apt-get update',
    'apt-get install -y --no-install-recommends -t sid hyprland=0.57.2+ds-1 hyprlock hyprpaper foot seatd libegl-mesa0 libgl1-mesa-dri',
    'apt-get clean',
    'rm -rf /var/lib/apt/lists/*',
  ].join(' && ')], { pty: false, user: 'root', env: { DEBIAN_FRONTEND: 'noninteractive' } });
  const streams = [
    install.stdout.pipeTo(new WritableStream({ write: bytes => process.stdout.write(bytes) })),
    install.stderr.pipeTo(new WritableStream({ write: bytes => process.stderr.write(bytes) })),
  ];
  const result = await install.ended;
  await Promise.all(streams);
  if (result.type !== 'exit' || result.code !== 0) throw new Error('Guest packages did not install.');
  await run('tar', ['-xzC', '/'], { user: 'root', input: await readFile(join(scratch, 'tuigreet.tar.gz')) });
  await run('ln', ['-sfn', tuigreet + '/bin/tuigreet', '/usr/local/bin/tuigreet'], { user: 'root' });

  await run('mkdir', ['-p', ...['terminus', 'sessions', 'greeter', 'check'].map(name => runtime + '/' + name)]);
  await run('cp', ['/usr/share/wayland-sessions/hyprland.desktop', runtime + '/sessions/']);
  await run('tar', ['-xzC', runtime + '/terminus'], { input: await readFile(join(scratch, 'terminus.tar.gz')) });
  await write(runtime + '/fonts.conf', `<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <dir>${runtime}/terminus</dir>
  <cachedir>${runtime}/font-cache</cachedir>
  <selectfont><acceptfont><glob>${runtime}/terminus/*.otb</glob></acceptfont></selectfont>
</fontconfig>`);
  await write(runtime + '/greeter.ini', await readFile(new URL('./greeter-foot.ini', import.meta.url), 'utf8'));
  console.log(await run('Hyprland', ['--version']));
  console.log(await run('fc-match', ['Terminus:pixelsize=16'], { env: { FONTCONFIG_FILE: runtime + '/fonts.conf' } }));
} finally {
  await vm.sync();
  vm.stop();
}
