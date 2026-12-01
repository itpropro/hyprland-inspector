#!/usr/bin/env bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends erofs-utils e2fsprogs python3 binutils-aarch64-linux-gnu >/dev/null

rm -rf /tmp/root /tmp/upper
mkdir -p /tmp/root /tmp/upper

if [ -f /input/base.erofs ]; then
  echo "Extracting existing inspector.erofs..."
  fsck.erofs --extract=/tmp/root /input/base.erofs >/dev/null
else
  echo "Extracting debian.erofs..."
  fsck.erofs --extract=/tmp/root /input/debian.erofs >/dev/null

  echo "Extracting inspector.ext4 upper layer..."
  debugfs -R "rdump /distros/debian/upper /tmp/upper" /input/inspector.ext4 >/dev/null 2>&1

  python3 - <<'PY'
import os
import shutil
import stat
from pathlib import Path

root = Path('/tmp/root')
upper = Path('/tmp/upper/upper') if (Path('/tmp/upper/upper')).is_dir() else Path('/tmp/upper')

def apply_upper(src_dir: Path, dst_dir: Path):
    dst_dir.mkdir(parents=True, exist_ok=True)
    for entry in os.scandir(src_dir):
        src = Path(entry.path)
        dst = dst_dir / entry.name
        st = os.lstat(src)
        mode = st.st_mode
        # OverlayFS whiteout (char device 0,0)
        if stat.S_ISCHR(mode) and os.major(st.st_rdev) == 0 and os.minor(st.st_rdev) == 0:
            if dst.is_symlink() or dst.is_file():
                dst.unlink()
            elif dst.is_dir():
                shutil.rmtree(dst)
            continue
        if stat.S_ISDIR(mode):
            if dst.is_symlink() or dst.is_file():
                dst.unlink()
            dst.mkdir(exist_ok=True)
            os.chown(dst, st.st_uid, st.st_gid)
            os.chmod(dst, stat.S_IMODE(mode))
            apply_upper(src, dst)
        else:
            if dst.is_dir() and not dst.is_symlink():
                shutil.rmtree(dst)
            elif dst.exists() or dst.is_symlink():
                dst.unlink()
            if stat.S_ISLNK(mode):
                os.symlink(os.readlink(src), dst)
                os.lchown(dst, st.st_uid, st.st_gid)
            elif stat.S_ISREG(mode):
                shutil.copyfile(src, dst)
                os.chown(dst, st.st_uid, st.st_gid)
                os.chmod(dst, stat.S_IMODE(mode))

apply_upper(upper, root)
PY
  rm -rf /tmp/upper
fi

if [ -f /input/mesa-ipc.tar.gz ]; then
  echo "Removing bloated unused libraries, binutils, and docs..."
  rm -rf \
    /tmp/root/usr/lib/aarch64-linux-gnu/libLLVM* \
    /tmp/root/usr/lib/aarch64-linux-gnu/libz3* \
    /tmp/root/usr/lib/aarch64-linux-gnu/libgallium-*.so \
    /tmp/root/usr/lib/aarch64-linux-gnu/dri \
    /tmp/root/usr/lib/aarch64-linux-gnu/gbm \
    /tmp/root/usr/lib/aarch64-linux-gnu/libEGL_mesa.so* \
    /tmp/root/usr/lib/aarch64-linux-gnu/libgbm.so* \
    /tmp/root/usr/lib/aarch64-linux-gnu/libbfd* \
    /tmp/root/usr/lib/aarch64-linux-gnu/libopcodes* \
    /tmp/root/usr/lib/aarch64-linux-gnu/libgprofng* \
    /tmp/root/usr/lib/aarch64-linux-gnu/libctf* \
    /tmp/root/usr/lib/aarch64-linux-gnu/libsframe* \
    /tmp/root/usr/bin/aarch64-linux-gnu-* \
    /tmp/root/usr/bin/ld \
    /tmp/root/usr/bin/ld.bfd \
    /tmp/root/usr/bin/as \
    /tmp/root/usr/bin/objdump \
    /tmp/root/usr/bin/objcopy \
    /tmp/root/usr/bin/readelf \
    /tmp/root/usr/bin/gprof* \
    /tmp/root/usr/bin/strip \
    /tmp/root/usr/bin/nm \
    /tmp/root/usr/bin/ar \
    /tmp/root/usr/bin/ranlib \
    /tmp/root/usr/bin/hyprpm \
    /tmp/root/usr/bin/start-hyprland \
    /tmp/root/usr/bin/localedef \
    /tmp/root/usr/bin/glycin-thumbnailer \
    /tmp/root/usr/share/man \
    /tmp/root/usr/share/info \
    /tmp/root/usr/share/icons \
    /tmp/root/usr/share/bash-completion \
    /tmp/root/usr/share/zsh \
    /tmp/root/usr/share/fish \
    /tmp/root/usr/share/gdb \
    /tmp/root/usr/share/gcc \
    /tmp/root/usr/share/bug \
    /tmp/root/usr/share/lintian \
    /tmp/root/usr/share/apport \
    /tmp/root/usr/share/sounds \
    /tmp/root/var/cache/apt \
    /tmp/root/var/lib/apt/lists \
    /tmp/root/var/log/* \
    /tmp/root/etc/ld.so.cache

  echo "Installing minimal virgl-only Mesa and inspector-ipc..."
  tar -xzf /input/mesa-ipc.tar.gz -C /tmp/root
fi

rm -f /tmp/root/etc/rc*.d/*seatd* /tmp/root/usr/local/bin/inspector-init
if [ -f /input/inspector-ipc ]; then
  install -D -m 0755 -o 0 -g 0 /input/inspector-ipc /tmp/root/usr/local/bin/inspector-ipc
fi

# Keep only virtio_gpu & default drirc
find /tmp/root/usr/share/drirc.d -type f ! -name '00-mesa-defaults.conf' ! -name '00-virtio_gpu-defaults.conf' -delete 2>/dev/null || true
# Keep only copyright notices under /usr/share/doc
find /tmp/root/usr/share/doc -type f ! -name 'copyright' -delete 2>/dev/null || true
find /tmp/root/usr/share/doc -type d -empty -delete 2>/dev/null || true
# Keep only English locales
find /tmp/root/usr/share/locale -mindepth 1 -maxdepth 1 ! -name 'en*' -exec rm -rf {} + 2>/dev/null || true
# Trim unused i18n/docs inside Nix closure for tuigreet (runs with C.UTF-8)
rm -rf /tmp/root/nix/store/*/share/i18n /tmp/root/nix/store/*/share/locale /tmp/root/nix/store/*/share/man /tmp/root/nix/store/*/share/doc /tmp/root/nix/store/*/share/info 2>/dev/null || true

echo "Baking inspector runtime assets and inspector-init..."
install -d -m 0755 -o 1000 -g 1000 /tmp/root/home/user/.inspector /tmp/root/home/user/.inspector/live
install -m 0644 -o 1000 -g 1000 /assets/wallpaper.jpg /tmp/root/home/user/.inspector/wallpaper.jpg
install -m 0644 -o 1000 -g 1000 /assets/greeter-foot.ini /tmp/root/home/user/.inspector/greeter.ini

if [ -f /input/ld.so.cache ]; then
  install -m 0644 -o 0 -g 0 /input/ld.so.cache /tmp/root/etc/ld.so.cache
fi
if [ -d /input/font-cache ]; then
  rm -rf /tmp/root/home/user/.inspector/font-cache
  cp -a /input/font-cache /tmp/root/home/user/.inspector/font-cache
  chown -R 1000:1000 /tmp/root/home/user/.inspector/font-cache
fi

printf 'hyprland-inspector\n' > /tmp/root/usr/lib/kw-image

echo "Building 3-tier incremental Zstd EROFS image..."
python3 - <<'PY'
import os
import re
import struct
import subprocess
import tarfile
from pathlib import Path

root = Path('/tmp/root')
lib_dirs = [root / 'usr/lib/aarch64-linux-gnu', root / 'usr/lib']

def resolve_in_root(rel: str, depth: int = 0):
    """Resolve a path inside `root` without following symlinks outside `root`."""
    if depth > 24:
        return None, set()
    parts = [p for p in Path(rel.lstrip('/')).parts if p not in ('', '.')]
    cur = root
    cur_rel = []
    symlinks = set()
    for i, part in enumerate(parts):
        if part == '..':
            if cur_rel:
                cur_rel.pop()
                cur = root.joinpath(*cur_rel) if cur_rel else root
            continue
        nxt = cur / part
        nxt_rel = '/'.join(cur_rel + [part])
        if nxt.is_symlink():
            symlinks.add(nxt_rel)
            target = os.readlink(nxt)
            rest = parts[i + 1:]
            if target.startswith('/'):
                joined = target.lstrip('/')
            else:
                joined = '/'.join(cur_rel + [target])
            if rest:
                joined = (joined + '/' + '/'.join(rest)).lstrip('/')
            res, sub_links = resolve_in_root(joined, depth + 1)
            symlinks.update(sub_links)
            return res, symlinks
        if not nxt.exists():
            return None, symlinks
        cur = nxt
        cur_rel.append(part)
    return '/'.join(cur_rel), symlinks

def resolve_lib(soname: str):
    for d in lib_dirs:
        p = d / soname
        if p.exists() or p.is_symlink():
            return str(p.relative_to(root))
    return None

def collect_elf_deps(seeds):
    seen = set()
    queue = [rel.lstrip('/') for rel in seeds]
    while queue:
        rel = queue.pop()
        canon, links = resolve_in_root(rel)
        seen.update(links)
        if not canon or canon in seen:
            continue
        seen.add(canon)
        p = root / canon
        if not p.is_file():
            continue
        out = subprocess.run(['aarch64-linux-gnu-readelf', '-d', str(p)], capture_output=True, text=True)
        if out.returncode != 0:
            continue
        for soname in re.findall(r'\(NEEDED\).*?\[(.*?)\]', out.stdout):
            lp = resolve_lib(soname)
            if lp is not None:
                queue.append(lp)
    return seen

# Tier 1: Boot-hot files (init + seatd + inspector-ipc + Hyprland + Mesa virgl + hyprpaper)
tier1_seeds = [
    'usr/lib/aarch64-linux-gnu/ld-linux-aarch64.so.1',
    'lib/ld-linux-aarch64.so.1',
    'usr/bin/Hyprland',
    'usr/bin/hyprpaper',
    'usr/sbin/seatd',
    'usr/local/bin/inspector-ipc',
    'usr/lib/aarch64-linux-gnu/libEGL_mesa.so.0',
    'usr/lib/aarch64-linux-gnu/libgbm.so.1',
    'usr/lib/aarch64-linux-gnu/gbm/dri_gbm.so',
    'usr/lib/aarch64-linux-gnu/libgallium-26.2.7.so',
    'usr/lib/aarch64-linux-gnu/libGLdispatch.so.0',
    'usr/lib/aarch64-linux-gnu/libEGL.so.1',
    'usr/lib/aarch64-linux-gnu/libGLESv2.so.2',
    'usr/lib/aarch64-linux-gnu/libnss_files.so.2',
    'usr/lib/aarch64-linux-gnu/libgcc_s.so.1',
    'usr/bin/dash',
    'usr/bin/sh',
    'bin/sh',
    'sbin/init',
    'usr/bin/install',
    'usr/bin/mkdir',
    'usr/bin/cat',
    'usr/bin/touch',
    'usr/bin/sleep',
    'usr/bin/env',
    'usr/bin/rm',
    'usr/bin/kill',
    'usr/bin/chmod',
]
tier1 = collect_elf_deps(tier1_seeds)
for prefix in [
    'bin',
    'sbin',
    'lib',
    'etc',
    'usr/lib/kw-distro',
    'usr/lib/kw-image',
    'usr/share/glvnd',
    'usr/share/drirc.d',
    'usr/share/xkeyboard-config-2',
    'usr/share/X11/locale/en_US.UTF-8',
    'usr/lib/file',
    'home/user/.inspector/wallpaper.jpg',
    'home/user/.inspector/fonts.conf',
    'home/user/.inspector/live',
]:
    target = root / prefix
    if target.is_symlink() or target.is_file():
        tier1.add(prefix)
    elif target.is_dir():
        for dirpath, dirnames, filenames in os.walk(target):
            rel_d = str(Path(dirpath).relative_to(root))
            tier1.add(rel_d)
            for d in dirnames:
                p = Path(dirpath) / d
                if p.is_symlink():
                    tier1.add(str(p.relative_to(root)))
            for name in filenames:
                tier1.add(str((Path(dirpath) / name).relative_to(root)))

# Tier 2: Warm interactive tools (Foot, Hyprlock, Tuigreet, fonts, font-cache, hyprctl)
tier2_seeds = [
    'usr/bin/foot',
    'usr/bin/footclient',
    'usr/bin/hyprlock',
    'usr/bin/hyprctl',
    'usr/bin/tar',
    'usr/bin/bash',
    'usr/local/bin/tuigreet',
]
tier2 = collect_elf_deps(tier2_seeds) - tier1
for prefix in [
    'home/user/.inspector/terminus',
    'home/user/.inspector/font-cache',
    'home/user/.inspector/greeter.ini',
    'home/user/.inspector/sessions',
    'nix',
]:
    target = root / prefix
    if target.is_symlink() or target.is_file():
        if prefix not in tier1:
            tier2.add(prefix)
    elif target.is_dir():
        for dirpath, dirnames, filenames in os.walk(target):
            rel_d = str(Path(dirpath).relative_to(root))
            if rel_d not in tier1:
                tier2.add(rel_d)
            for d in dirnames:
                p = Path(dirpath) / d
                if p.is_symlink():
                    rel_l = str(p.relative_to(root))
                    if rel_l not in tier1:
                        tier2.add(rel_l)
            for name in filenames:
                rel_f = str((Path(dirpath) / name).relative_to(root))
                if rel_f not in tier1:
                    tier2.add(rel_f)

all_entries = []
valid_entries = set()
for dirpath, dirnames, filenames in os.walk(root):
    dirnames.sort()
    filenames.sort()
    rel_d = Path(dirpath).relative_to(root)
    if str(rel_d) != '.':
        s = str(rel_d)
        all_entries.append(s)
        valid_entries.add(s)
    for d in dirnames:
        p = Path(dirpath) / d
        if p.is_symlink():
            s = str(rel_d / d) if str(rel_d) != '.' else d
            all_entries.append(s)
            valid_entries.add(s)
    for name in filenames:
        s = str(rel_d / name) if str(rel_d) != '.' else name
        all_entries.append(s)
        valid_entries.add(s)

seen_all = set()
ordered_t1, ordered_t2, ordered_t3 = [], [], []

def add_with_parents(rel: str, bucket: list):
    if rel not in valid_entries:
        return
    parts = Path(rel).parts
    for i in range(1, len(parts)):
        parent = str(Path(*parts[:i]))
        if parent not in seen_all and parent in valid_entries:
            seen_all.add(parent)
            bucket.append(parent)
    if rel not in seen_all:
        seen_all.add(rel)
        bucket.append(rel)

for rel in sorted(tier1):
    add_with_parents(rel, ordered_t1)

for rel in sorted(tier2):
    add_with_parents(rel, ordered_t2)

for rel in all_entries:
    if rel not in seen_all:
        add_with_parents(rel, ordered_t3)

print(f"EROFS tiers: tier1={len(ordered_t1)}, tier2={len(ordered_t2)}, tier3={len(ordered_t3)}, total={len(seen_all)}/{len(valid_entries)}")

erofs_out = '/output/inspector.erofs'
if os.path.exists(erofs_out):
    os.unlink(erofs_out)

def write_layer_tar(entries: list, tar_path: str):
    # Always include parent directories with exact mode/owner so incremental merge preserves permissions
    needed_dirs = set()
    for rel in entries:
        parts = Path(rel).parts
        for i in range(1, len(parts)):
            needed_dirs.add(str(Path(*parts[:i])))
    emitted = set()
    with tarfile.open(tar_path, 'w') as tf:
        for d in sorted(needed_dirs):
            if d in valid_entries and d not in emitted:
                full = root / d
                if full.is_dir() and not full.is_symlink():
                    ti = tf.gettarinfo(str(full), arcname=d)
                    ti.mtime = 0
                    tf.addfile(ti)
                    emitted.add(d)
        for rel in entries:
            if rel in emitted:
                continue
            emitted.add(rel)
            full = root / rel
            ti = tf.gettarinfo(str(full), arcname=rel)
            ti.mtime = 0
            if ti.isreg():
                with open(full, 'rb') as fh:
                    tf.addfile(ti, fh)
            else:
                tf.addfile(ti)

def run_mkfs(tar_path: str, incremental: bool):
    cmd = [
        'mkfs.erofs',
        '--quiet',
        '--tar=f',
        '-zzstd,level=15',
        '-C131072',
        '-Ededupe',
        '-L', 'kwroot',
        '-T', '0',
    ]
    if incremental:
        cmd.append('--incremental=data')
    else:
        cmd.append('--MZ=id')
    cmd += [erofs_out, tar_path]
    subprocess.run(cmd, check=True)

write_layer_tar(ordered_t1, '/tmp/tier1.tar')
run_mkfs('/tmp/tier1.tar', incremental=False)
t1_end = os.path.getsize(erofs_out)
os.unlink('/tmp/tier1.tar')

write_layer_tar(ordered_t2, '/tmp/tier2.tar')
run_mkfs('/tmp/tier2.tar', incremental=True)
t2_end = os.path.getsize(erofs_out)
os.unlink('/tmp/tier2.tar')

write_layer_tar(ordered_t3, '/tmp/tier3.tar')
run_mkfs('/tmp/tier3.tar', incremental=True)
size = os.path.getsize(erofs_out)
os.unlink('/tmp/tier3.tar')

# Round up to 256 KiB HttpBase chunk boundary
chunk = 262144
prefetch = min(size, ((t1_end + chunk - 1) // chunk) * chunk)
background = min(size, ((t2_end + chunk - 1) // chunk) * chunk)
print(f"inspector.erofs size={size/1048576:.2f} MiB, tier1={t1_end/1048576:.2f} MiB -> prefetch={prefetch/1048576:.2f} MiB, tier1+2={t2_end/1048576:.2f} MiB -> background={background/1048576:.2f} MiB")

for sample in ['/usr/bin/Hyprland', '/usr/lib/aarch64-linux-gnu/libgallium-26.2.7.so', '/usr/bin/foot', '/usr/bin/hyprlock', '/usr/bin/dpkg']:
    out = subprocess.run(['dump.erofs', f'--path={sample}', '-e', erofs_out], capture_output=True, text=True)
    if out.returncode == 0:
        ext = next((l.strip() for l in out.stdout.splitlines() if '..' in l), '(inline)')
        print(f"  layout {sample:46s} -> {ext}")

# Write 136-byte KWDISTRO header at offset 0 (first 1024 bytes before EROFS superblock are unused padding)
header = bytearray(136)
header[0:8] = b'KWDISTRO'
struct.pack_into('<IIQQ', header, 8, 1, 136, size, prefetch)
distro = b'debian'
image = b'hyprland-inspector'
header[32:32+len(distro)] = distro
header[64:64+len(image)] = image
struct.pack_into('<Q', header, 128, background)
with open(erofs_out, 'r+b') as fh:
    fh.seek(0)
    fh.write(header)
PY

fsck.erofs /output/inspector.erofs
dump.erofs /output/inspector.erofs
ls -lh /output/inspector.erofs
