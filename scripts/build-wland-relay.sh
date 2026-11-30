#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
project_dir=$PWD
relay_version=0.1.0-261125-0023837
relay_revision=002383796c74597894915157484431dd4afdf1f0
zig_version=0.16.0

if [[ $(uname -s) != Linux || $(uname -m) != x86_64 ]]; then
  printf '%s\n' 'This relay build targets Linux x86-64.' >&2
  exit 1
fi
if [[ $(bun -p 'require("./node_modules/wland/package.json").version') != "$relay_version" ]]; then
  printf 'The relay patch requires wland %s.\n' "$relay_version" >&2
  exit 1
fi

relay_stage=$(mktemp -d -p /tmp hyprland-inspector-relay.XXXXXX)
trap 'rm -rf -- "$relay_stage"' EXIT
fetch_archive() {
  local url=$1 digest=$2 target=$3
  curl -fsSL "$url" -o "$target"
  printf '%s  %s\n' "$digest" "$target" | sha256sum --check --status
}

zig_bin=${INSPECTOR_ZIG:-}
if [[ -z "$zig_bin" ]]; then
  zig_archive="zig-x86_64-linux-$zig_version"
  fetch_archive "https://ziglang.org/download/$zig_version/$zig_archive.tar.xz" \
    70e49664a74374b48b51e6f3fdfbf437f6395d42509050588bd49abe52ba3d00 "$relay_stage/zig.tar.xz"
  tar -xJf "$relay_stage/zig.tar.xz" -C "$relay_stage"
  zig_bin="$relay_stage/$zig_archive/zig"
else
  zig_bin=$(realpath -- "$(command -v -- "$zig_bin")")
fi
if [[ $("$zig_bin" version) != "$zig_version" ]]; then
  printf 'The relay build requires Zig %s.\n' "$zig_version" >&2
  exit 1
fi

fetch_archive "https://codeload.github.com/pithings/wland/tar.gz/$relay_revision" \
  2d7116254d2aa9a2d71ae69cc4ab57311a82d6bae7a2e55c3f6bc01bb2c9cae9 "$relay_stage/source.tar.gz"
mkdir "$relay_stage/source"
tar -xzf "$relay_stage/source.tar.gz" --strip-components=1 -C "$relay_stage/source"
cd "$relay_stage/source"
patch -p1 --batch -i "$project_dir/scripts/wland-relay.patch"
"$zig_bin" build -Dcpu=native -Dversion="$relay_version" --global-cache-dir "$relay_stage/zig-cache" --prefix "$relay_stage/build"

relay_bin="$project_dir/node_modules/wland/zig-out/bin/wlandr"
"$relay_stage/build/bin/wlandr" --version
install -D -m 755 "$relay_stage/build/bin/wlandr" "$relay_bin"
