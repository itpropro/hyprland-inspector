#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
scratch=$(mktemp -d -p /tmp hyprland-inspector-guest.XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT

container_engine=${CONTAINER_ENGINE:-}
if [ -z "$container_engine" ]; then
  if command -v podman >/dev/null 2>&1; then
    container_engine=podman
  else
    container_engine=docker
  fi
fi

image=docker.io/library/debian@sha256:01c15a9b50a3fed88d497ce199cbaabf5ef2d8ef227fe1f2142ddd1b07a32eae
nixpkgs='github:nixos/nixpkgs/02c087f3fe673c9e317f206a627cb6b910336dbe'
mesa_version=26.2.7
mesa_hash=04294f75d22e9f61cd1e050206bc48b3d39366e788f1803a3368e3d5a872ce18

tuigreet=$(nix build --no-link --print-out-paths "$nixpkgs#legacyPackages.aarch64-linux.tuigreet")
terminus=$(nix build --no-link --print-out-paths "$nixpkgs#terminus_font")
nix path-info -r "$tuigreet" | sed 's,^/,,' > "$scratch/tuigreet-closure"
tar -C / -czf "$scratch/tuigreet.tar.gz" -T "$scratch/tuigreet-closure"
tar -C "$terminus/share/fonts/terminus" -czf "$scratch/terminus.tar.gz" .

curl -fsSL "https://archive.mesa3d.org/mesa-$mesa_version.tar.xz" -o "$scratch/mesa.tar.xz"
printf '%s  %s\n' "$mesa_hash" "$scratch/mesa.tar.xz" | sha256sum --check --status

"$container_engine" run --rm --tmpfs /tmp:rw,exec \
  --volume "$scratch:/output" \
  --volume "$root/scripts/inspector-ipc.c:/inspector-ipc.c:ro" \
  --volume "$root/scripts/package-mesa-ipc.sh:/package-mesa-ipc.sh:ro" \
  "$image" bash /package-mesa-ipc.sh

node "$root/scripts/build-guest.mjs" "$scratch" "$tuigreet"

pack_erofs() {
  local extra=("$@")
  "$container_engine" run --rm --tmpfs /tmp:rw,exec,size=2g \
    --volume "$scratch/debian.erofs:/input/debian.erofs:ro" \
    --volume "$scratch/inspector.ext4:/input/inspector.ext4:ro" \
    --volume "$scratch/mesa-ipc.tar.gz:/input/mesa-ipc.tar.gz:ro" \
    --volume "$root/src/wallpaper.jpg:/assets/wallpaper.jpg:ro" \
    --volume "$root/scripts/greeter-foot.ini:/assets/greeter-foot.ini:ro" \
    --volume "$root/scripts/pack-erofs.sh:/pack-erofs.sh:ro" \
    --volume "$scratch:/output" \
    "${extra[@]}" \
    "$image" bash /pack-erofs.sh
}

pack_erofs

# Generate ARM64 ld.so.cache and fontconfig cache inside the guest, then bake them in.
node --input-type=module - "$scratch" <<'JS'
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createKernel } from 'unkernel/node';

const scratch = process.argv[2];
const vm = await createKernel({ distro: join(scratch, 'inspector.erofs'), memoryMiB: 768 });
try {
  await vm.exec('ldconfig', [], { user: 'root' });
  await vm.exec('fc-cache', ['-f'], { user: 'user', env: { FONTCONFIG_FILE: '/home/user/.inspector/fonts.conf' } });
  const ldB64 = (await vm.exec('base64', ['/etc/ld.so.cache'], { user: 'root', encoding: 'utf8' })).stdout;
  writeFileSync(join(scratch, 'ld.so.cache'), Buffer.from(ldB64, 'base64'));
  const fcB64 = (await vm.exec('sh', ['-c', 'tar -cf - -C /home/user/.inspector/font-cache . | base64'], { user: 'user', encoding: 'utf8' })).stdout;
  writeFileSync(join(scratch, 'font-cache.tar'), Buffer.from(fcB64, 'base64'));
} finally {
  vm.stop();
}
JS
mkdir -p "$scratch/font-cache"
tar -xf "$scratch/font-cache.tar" -C "$scratch/font-cache"

pack_erofs \
  --volume "$scratch/ld.so.cache:/input/ld.so.cache:ro" \
  --volume "$scratch/font-cache:/input/font-cache:ro"

mkdir -p -- "$root/guest-images"
if [ -O "$scratch/inspector.erofs" ]; then
  mv -- "$scratch/inspector.erofs" "$root/guest-images/inspector.erofs"
else
  cp --reflink=auto -- "$scratch/inspector.erofs" "$root/guest-images/inspector.erofs"
fi
