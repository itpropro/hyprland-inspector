#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
scratch=$(mktemp -d -p /tmp hyprland-inspector-waybar-build.XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT

container_engine=${CONTAINER_ENGINE:-}
if [ -z "$container_engine" ]; then
  if command -v podman >/dev/null 2>&1; then
    container_engine=podman
  else
    container_engine=docker
  fi
fi

version=0.16.0
source_hash=ce74962053002c35e80f569298baebd6887088c80454d0ce9a2c9ca5e21e97c7
image=docker.io/library/debian@sha256:01c15a9b50a3fed88d497ce199cbaabf5ef2d8ef227fe1f2142ddd1b07a32eae
nixpkgs='github:nixos/nixpkgs/02c087f3fe673c9e317f206a627cb6b910336dbe'
curl -fsSL "https://codeload.github.com/Alexays/Waybar/tar.gz/refs/tags/$version" -o "$scratch/source.tar.gz"
printf '%s  %s\n' "$source_hash" "$scratch/source.tar.gz" | sha256sum --check --status

nf=$(nix build --no-link --print-out-paths "$nixpkgs#nerd-fonts.symbols-only")
jb=$(nix build --no-link --print-out-paths "$nixpkgs#jetbrains-mono")
em=$(nix build --no-link --print-out-paths "$nixpkgs#noto-fonts-monochrome-emoji")
mkdir -p "$scratch/fonts"
cp "$jb/share/fonts/truetype/JetBrainsMono-Regular.ttf" \
   "$jb/share/fonts/truetype/JetBrainsMono-Bold.ttf" \
   "$nf/share/fonts/truetype/NerdFonts/Symbols/SymbolsNerdFont-Regular.ttf" \
   "$em/share/fonts/noto/NotoEmoji.ttf" \
   "$scratch/fonts/"

extra=(--volume "$scratch/fonts:/input/fonts:ro")
if [ -f "$root/guest-images/inspector.erofs" ]; then
  extra+=(--volume "$root/guest-images/inspector.erofs:/input/inspector.erofs:ro")
fi

"$container_engine" run --rm --tmpfs /tmp:rw,exec --volume "$scratch:/output" \
  --volume "$root/scripts/package-waybar.sh:/package-waybar.sh:ro" "${extra[@]}" "$image" bash /package-waybar.sh

mkdir -p "$root/guest-images/status-bars"
if [ -O "$scratch/waybar.tar.gz" ]; then
  mv -- "$scratch/waybar.tar.gz" "$root/guest-images/status-bars/waybar.tar.gz"
else
  cp --reflink=auto -- "$scratch/waybar.tar.gz" "$root/guest-images/status-bars/waybar.tar.gz"
fi
