#!/usr/bin/env bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
dpkg --add-architecture arm64
apt-get update -qq
apt-get install -y --no-install-recommends \
  gcc g++ g++-aarch64-linux-gnu meson ninja-build pkgconf python3 erofs-utils \
  libwayland-bin libwayland-dev:arm64 wayland-protocols \
  libgtkmm-3.0-dev:arm64 libgtk-layer-shell-dev:arm64 \
  libjsoncpp-dev:arm64 libfmt-dev:arm64 libspdlog-dev:arm64 \
  libudev-dev:arm64 libxkbcommon-dev:arm64 libxkbregistry-dev:arm64 libhowardhinnant-date-dev:arm64

cd /tmp
mkdir source
tar -xf /output/source.tar.gz -C source --strip-components=1
cat > arm64.ini <<'CROSS'
[binaries]
c = 'aarch64-linux-gnu-gcc'
cpp = 'aarch64-linux-gnu-g++'
ar = 'aarch64-linux-gnu-ar'
pkg-config = 'pkg-config'
strip = 'aarch64-linux-gnu-strip'

[properties]
pkg_config_libdir = ['/usr/lib/aarch64-linux-gnu/pkgconfig', '/usr/share/pkgconfig']
needs_exe_wrapper = true

[host_machine]
system = 'linux'
cpu_family = 'aarch64'
cpu = 'armv8-a'
endian = 'little'
CROSS

meson setup build source --cross-file arm64.ini --wrap-mode=nodownload -Dauto_features=disabled -Dlibudev=enabled
meson compile -C build --jobs 8

mkdir -p bar/bin bar/lib bar/licenses
cp build/waybar bar/bin/waybar
aarch64-linux-gnu-strip bar/bin/waybar
cp source/LICENSE bar/licenses/waybar
# Follow the ELF dependencies. Skip glibc and libraries already present in inspector.erofs.
python3 - <<'PY'
import re
import shutil
import subprocess
from pathlib import Path

output = Path('bar')
libraries = Path('/usr/lib/aarch64-linux-gnu')
guest_libs = {
    'ld-linux-aarch64.so.1', 'libc.so.6', 'libdl.so.2', 'libm.so.6',
    'libpthread.so.0', 'libresolv.so.2', 'librt.so.1', 'libutil.so.1',
}
erofs = Path('/input/inspector.erofs')
if erofs.is_file():
    listing = subprocess.check_output(['dump.erofs', '--ls', '--path=/usr/lib/aarch64-linux-gnu', str(erofs)], text=True)
    for line in listing.splitlines():
        parts = line.split()
        if parts and '.so' in parts[-1]:
            guest_libs.add(parts[-1])
print(f"Deduplicating Waybar against {len(guest_libs)} guest libraries")

seen = set(guest_libs)
bundled = 0
queue = [output / 'bin/waybar']
while queue:
    binary = queue.pop()
    entries = subprocess.check_output(['aarch64-linux-gnu-readelf', '-d', binary], text=True)
    for soname in re.findall(r'\(NEEDED\).*?\[(.*?)\]', entries):
        if soname in seen:
            continue
        seen.add(soname)
        path = libraries / soname
        actual = path.resolve(strict=True)
        dest = output / 'lib' / soname
        shutil.copyfile(actual, dest)
        subprocess.run(['aarch64-linux-gnu-strip', '--strip-unneeded', str(dest)], check=True)
        bundled += 1
        queue.append(actual)
        owner = subprocess.check_output(['dpkg-query', '-S', actual], text=True).split(': ')
        package = owner[0].split(':')[0]
        copyright_path = Path('/usr/share/doc') / package / 'copyright'
        shutil.copyfile(copyright_path, output / 'licenses' / package)
print(f"Bundled {bundled} Waybar-only libraries")
PY

if [ -d /input/fonts ]; then
  mkdir -p bar/fonts
  cp /input/fonts/*.ttf bar/fonts/
fi

tar --sort=name --mtime=@0 --owner=0 --group=0 -czf /output/waybar.tar.gz -C bar bin lib licenses $([ -d bar/fonts ] && printf fonts)
