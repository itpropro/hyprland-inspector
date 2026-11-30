#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
scratch=$(mktemp -d -p /tmp hyprland-inspector-waybar-build.XXXXXX)
trap 'rm -rf -- "$scratch"' EXIT

version=0.16.0
source_hash=ce74962053002c35e80f569298baebd6887088c80454d0ce9a2c9ca5e21e97c7
image=docker.io/library/debian@sha256:01c15a9b50a3fed88d497ce199cbaabf5ef2d8ef227fe1f2142ddd1b07a32eae
curl -fsSL "https://codeload.github.com/Alexays/Waybar/tar.gz/refs/tags/$version" -o "$scratch/source.tar.gz"
printf '%s  %s\n' "$source_hash" "$scratch/source.tar.gz" | sha256sum --check --status

podman run --rm --tmpfs /tmp:rw,exec --volume "$scratch:/output" \
  --volume "$root/scripts/package-waybar.sh:/package-waybar.sh:ro" "$image" bash /package-waybar.sh

mkdir -p "$root/guest-images/status-bars"
mv -- "$scratch/waybar.tar.gz" "$root/guest-images/status-bars/"
