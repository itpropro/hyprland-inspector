#!/usr/bin/env bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
dpkg --add-architecture arm64
apt-get update -qq
apt-get install -y --no-install-recommends \
  gcc g++ gcc-aarch64-linux-gnu g++-aarch64-linux-gnu \
  meson ninja-build pkgconf python3 python3-mako python3-yaml python3-packaging \
  bison flex glslang-tools xz-utils \
  libdrm-dev:arm64 libwayland-dev:arm64 libwayland-egl-backend-dev:arm64 wayland-protocols libwayland-bin \
  libexpat1-dev:arm64 zlib1g-dev:arm64 libzstd-dev:arm64 libelf-dev:arm64 \
  libglvnd-dev:arm64

cd /tmp
aarch64-linux-gnu-gcc -O2 -Wall -Wextra -o /tmp/inspector-ipc /inspector-ipc.c
aarch64-linux-gnu-strip /tmp/inspector-ipc

mkdir mesa-src
tar -xJf /output/mesa.tar.xz -C mesa-src --strip-components=1

cat > arm64.ini <<'CROSS'
[binaries]
c = 'aarch64-linux-gnu-gcc'
cpp = 'aarch64-linux-gnu-g++'
ar = 'aarch64-linux-gnu-ar'
strip = 'aarch64-linux-gnu-strip'
pkg-config = 'pkg-config'
wayland-scanner = '/usr/bin/wayland-scanner'

[properties]
pkg_config_libdir = ['/usr/lib/aarch64-linux-gnu/pkgconfig', '/usr/share/pkgconfig']
needs_exe_wrapper = true

[host_machine]
system = 'linux'
cpu_family = 'aarch64'
cpu = 'armv8-a'
endian = 'little'
CROSS

meson setup mesa-build mesa-src \
  --cross-file arm64.ini \
  --prefix=/usr \
  --libdir=lib/aarch64-linux-gnu \
  --buildtype=release \
  -Dplatforms=wayland \
  -Dgallium-drivers=virgl \
  -Dvulkan-drivers= \
  -Dllvm=disabled \
  -Dglx=disabled \
  -Degl=enabled \
  -Dgbm=enabled \
  -Dgles1=disabled \
  -Dgles2=enabled \
  -Dglvnd=enabled \
  -Dopengl=true \
  -Dvideo-codecs= \
  -Dgallium-va=disabled \
  -Dgallium-mediafoundation=disabled \
  -Dvalgrind=disabled \
  -Dlibunwind=disabled \
  -Dlmsensors=disabled \
  -Dbuild-tests=false

meson compile -C mesa-build --jobs "$(nproc)"
DESTDIR=/tmp/stage meson install -C mesa-build --no-rebuild --only-changed

install -D -m 755 /tmp/inspector-ipc /tmp/stage/usr/local/bin/inspector-ipc
rm -rf /tmp/stage/usr/include /tmp/stage/usr/lib/aarch64-linux-gnu/pkgconfig

# Strip all installed ARM64 shared libraries
find /tmp/stage/usr/lib/aarch64-linux-gnu -type f -name '*.so*' -exec aarch64-linux-gnu-strip --strip-unneeded {} +

echo "=== BUILT MESA + IPC SIZES ==="
find /tmp/stage -type f -exec ls -lh {} +
echo "=== CHECK DT_NEEDED (NO LLVM/Z3) ==="
for f in /tmp/stage/usr/lib/aarch64-linux-gnu/libgallium*.so /tmp/stage/usr/lib/aarch64-linux-gnu/libEGL_mesa.so.0.0.0 /tmp/stage/usr/lib/aarch64-linux-gnu/libgbm.so.1.0.0 /tmp/stage/usr/lib/aarch64-linux-gnu/dri/libdril_dri.so; do
  echo "--- $f ---"
  aarch64-linux-gnu-readelf -d "$f" | grep NEEDED || true
done

tar --sort=name --mtime=@0 --owner=0 --group=0 -czf /output/mesa-ipc.tar.gz -C /tmp/stage usr
