# Hyprland Inspector

Open a Hyprland config, adjust its appearance, and share a preview. The preview starts Hyprland 0.57.2 in an [unkernel](https://github.com/pithings/unkernel) Linux guest inside the browser.

## Build and run

Guest image preparation uses Node.js, Nix, and e2fsprogs. It installs ARM64 Debian packages, tuigreet 0.11.1, and the Terminus bitmap fonts. The guest has network access during image preparation.

```nu
bun ci
bun run build:guest
bun run start
```

Open `http://127.0.0.1:4173/`. Reuse the images in `guest-images/` when rebuilding the UI. The preview needs WebAssembly JSPI and WebGL 2.

## Hyprland session

Hyprland writes to the guest's virtual GPU. The page draws its scanout directly from the WebGL renderer. The running guest has no network or mounts from the device. Its disk writes live in memory for the session and **Stop session** shuts down the guest. **Start session** boots it again.

**Display** sets the virtual output size and scale. The default is 1920 × 1080 at 1×, or 960 × 540 on touch phones. The guest can advertise up to 4095 pixels per side. **Fit** scales the output into the stage, and **100%** allows panning at the output's full pixel size.

Hyprpaper sets the wallpaper. **New terminal** opens Foot. The first terminal starts a Foot server inside the guest, and later terminals share its font cache. **Lock screen** opens hyprlock, and **Desktop** unlocks the preview. **Greeter** runs Tuigreet in fullscreen Foot with Terminus. The **Greeter** tab accepts a TOML config and Tuigreet options from `services.greetd`. Tuigreet simulates authentication and power actions inside the preview.

With the preview focused, use **Super Q** for a terminal, **Super C** to close the focused window, and **Super 1–0** to switch or open workspaces 1 through 10. Add **Shift** to move the focused window there. The **Binds** tab lists the active shortcuts. Uploaded binds take priority over defaults for the same key combo.

Hardware controls and supported volume, brightness, and media bindings affect the guest preview. **Binds** lists uploaded shortcuts, and **Events** shows what fired.

## Status bars

Choose **Session → Status bar → Waybar** to show workspaces and a clock inside Hyprland. The inspector downloads the bar on first use and remembers the selection in this browser.

Open **Source → Waybar** to import a config with its CSS files. Choose **Apply to Waybar** to preview it. The preview uses guest workspaces and clocks, supplies sample data for hardware and script modules, and lists the adjustments it made. You can add TTF or OTF files for the current session. Shared links and downloaded previews include the config and CSS when you select **Include config source**.

To include Waybar in a build, run `bun run build:waybar` on an x86-64 Linux host with Podman, then run `bun run build`. The Waybar build cross-compiles the pinned release for the ARM64 guest. It packages the executable and its linked libraries separately from the guest disk images.

Add another bar in `src/status-bars.ts` and place its bundle at `guest-images/status-bars/<id>.tar.gz`. Put the executable in `bin/` and its libraries in `lib/` at the root of the archive. The registry supplies the launch arguments, default configuration files, and startup log marker.

## Import and share

Select `hyprland.lua` and its modules together. The **Source** tab shows alias choices and a report of skipped and unsupported settings. The preview uses an inspector-owned Lua entry to load modules and guard process launches. The import controls read the files you select.

**Share** puts a snapshot in the link fragment. Use **Include config source** to include the uploaded files, or **Download preview** to save the snapshot as JSON.

## Static hosting

Run `bun run build` and publish `dist/`. The host must support byte range requests for the guest images, serve WASM as `application/wasm`, and serve the page over HTTPS or localhost. The browser decompresses the kernel and streams boot disk blocks in first-read order. It reads other blocks from the guest images as needed. The host serves files and receives no config uploads, commands, or frame traffic.

The paths under `dist/guest/<image hash>/` and the `unkernel/kernel-*.wasm.gz` file are content-addressed and can be cached as immutable. Serve the compressed kernel and `boot-*.gz` files as gzip data without a `Content-Encoding` header. If you rebuild the guest images, the existing profile may no longer match. The browser then reads directly from the new disk images.

To refresh the profile, build with `INSPECTOR_TRACE_BOOT=1` and serve that build locally. Open it in Chromium with `playwright-cli`, run `playwright-cli run-code --filename=scripts/profile-guest-boot.js`, and save the result JSON to `scripts/guest-boot-profile.json`. Rebuild with tracing off to produce the new pack.

To serve through Tailscale on port 8446, set `INSPECTOR_TAILNET_ORIGIN` to the Serve origin and `INSPECTOR_TAILNET_LOGIN` to the allowed login. Run `bun run serve` and use the existing loopback route.

```nu
tailscale serve --https=8446 http://127.0.0.1:4173
```

## Checks

```nu
bun test
bun run typecheck
bun run build
```
