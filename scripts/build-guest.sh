#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
scratch=$(mktemp -d -p /tmp hyprland-inspector-guest.XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT

nixpkgs='github:nixos/nixpkgs/02c087f3fe673c9e317f206a627cb6b910336dbe'
tuigreet=$(nix build --no-link --print-out-paths "$nixpkgs#legacyPackages.aarch64-linux.tuigreet")
terminus=$(nix build --no-link --print-out-paths "$nixpkgs#terminus_font")
nix path-info -r "$tuigreet" | sed 's,^/,,' > "$scratch/tuigreet-closure"
tar -C / -czf "$scratch/tuigreet.tar.gz" -T "$scratch/tuigreet-closure"
tar -C "$terminus/share/fonts/terminus" -czf "$scratch/terminus.tar.gz" .

node "$root/scripts/build-guest.mjs" "$scratch" "$tuigreet"
status=0
e2fsck -fp "$scratch/inspector.ext4" || status=$?
(( status <= 2 ))
resize2fs -M "$scratch/inspector.ext4"

mkdir -p -- "$root/guest-images"
mv -- "$scratch/debian.erofs" "$scratch/inspector.ext4" "$root/guest-images/"
