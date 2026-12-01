# Hyprland Inspector

Open a Hyprland config, adjust its appearance, and share a preview. The preview starts Hyprland 0.57.2 in an [unkernel](https://github.com/pithings/unkernel) Linux guest inside the browser.

Live site: [itpropro.github.io/hyprland-inspector](https://itpropro.github.io/hyprland-inspector/)

## Build and run

Guest image preparation uses Node.js 24+, Nix, and Podman (or Docker via `CONTAINER_ENGINE=docker`). It builds ARM64 Debian packages, a virgl-only Mesa driver without LLVM, the vsock IPC helper, tuigreet 0.11.0, and the Terminus bitmap fonts into a single file-ordered EROFS image at `guest-images/inspector.erofs`. The guest has network access during image preparation.

Alternatively, download `inspector.erofs` and `waybar.tar.gz` from a [GitHub Release](https://github.com/itpropro/hyprland-inspector/releases) and place them at `guest-images/inspector.erofs` and `guest-images/status-bars/waybar.tar.gz`.

```nu
bun ci
bun run build:guest
bun run build:waybar
bun run start
```

Open `http://127.0.0.1:4173/`. Reuse `guest-images/inspector.erofs` when rebuilding the UI. The preview needs WebAssembly JSPI and WebGL 2.

## Hyprland session

Hyprland writes to the guest's virtual GPU. The page draws its scanout directly from the WebGL renderer. The running guest has no network or mounts from the device. Its disk writes live in memory for the session and **Stop session** shuts down the guest. **Start session** boots it again.

**Display** sets the virtual output size and scale. The default is 1920 × 1080 at 1×, or 960 × 540 on touch phones. The guest can advertise up to 4095 pixels per side. **Fit** scales the output into the stage, and **100%** allows panning at the output's full pixel size.

Hyprpaper sets the wallpaper. **New terminal** opens Foot. The first terminal starts a Foot server inside the guest, and later terminals share its font cache. **Lock screen** opens hyprlock, and **Desktop** unlocks the preview. **Greeter** runs Tuigreet in fullscreen Foot with Terminus. The **Greeter** tab accepts a TOML config and Tuigreet options from `services.greetd`. Tuigreet simulates authentication and power actions inside the preview.

With the preview focused, use **Super Q** for a terminal, **Super C** to close the focused window, and **Super 1–0** to switch or open workspaces 1 through 10. Add **Shift** to move the focused window there. The **Binds** tab lists the active shortcuts. Uploaded binds take priority over defaults for the same key combo.

Hardware controls and supported volume, brightness, and media bindings affect the guest preview. **Binds** lists uploaded shortcuts, and **Events** shows what fired.

## Status bars

Choose **Session -> Status bar -> Waybar** to show workspaces and a clock inside Hyprland. The inspector downloads the bar on first use and remembers the selection in this browser.

Open **Source -> Waybar** to import a config with its CSS files. Choose **Apply to Waybar** to preview it. The preview uses guest workspaces and clocks, supplies sample data for hardware and script modules, and lists the adjustments it made. You can add TTF or OTF files for the current session. Shared links and downloaded previews include the config and CSS when you select **Include config source**.

To include Waybar in a build, run `bun run build:waybar` on an x86-64 Linux host with Podman or Docker after `bun run build:guest`, then run `bun run build`. The Waybar build cross-compiles the pinned release for the ARM64 guest and skips shared libraries already present in `guest-images/inspector.erofs`.

## Import and share

Select local Hyprland files (`hyprland.lua`, `hyprland.conf`, sourced modules, `hyprlock.conf`, or `hyprpaper.conf`) with **Open config**, or load a public GitHub repository, GitHub Gist, or HTTPS file URL from the **Source** tab. The loader discovers Hyprland, Waybar, and Tuigreet files automatically and follows `require`, `source`, Waybar `include`, CSS `@import`, and git symlinks. The **Source** tab shows alias choices and a report of skipped and unsupported settings. The preview runs uploaded Lua through an inspector-owned entry that guards process launches.

**Share** builds a link you can post directly:

- `#gh=owner/repo` (or `#gh=owner/repo@ref/path`) opens a public GitHub repository or subfolder directly in the preview.
- `#gist=<id>` opens a public GitHub Gist containing Hyprland or Waybar files or an exported preview JSON file.
- `#url=<https-url>` opens a single CORS-enabled HTTPS file (preview JSON, `.lua`, `.conf`, or Waybar config).
- `#preview=...` embeds a compressed snapshot directly in the URL fragment when you share local edits.

Use **Download preview** to export the current setup as JSON.

## Static hosting and releases

Run `bun run build` and publish `dist/`. The host must support byte range requests for `inspector.erofs`, serve WASM as `application/wasm`, and serve the page over HTTPS or localhost. For 2-CPU `SharedArrayBuffer` SMP support, set `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. On static hosts that cannot configure custom headers, such as GitHub Pages, the built-in `coi-sw.js` service worker injects those headers on navigation and worker requests and falls back to the 1-CPU kernel when service workers are unavailable. The browser streams the compressed kernel into `WebAssembly.compileStreaming` and prefetches boot-critical EROFS tiers via range requests. The host serves static files only and receives no config uploads, commands, or frame traffic.

Hashed bundles (`main.*.js`, `style.*.css`), `dist/guest/<image hash>/inspector.erofs`, `dist/guest/waybar/<hash>/waybar.tar.gz`, and `unkernel/kernel-*.wasm.gz` are content-addressed and can be cached as immutable. Serve `unkernel/kernel-*.wasm.gz` as raw gzip bytes without a `Content-Encoding` header. The included `scripts/serve-static.ts` serves pre-compressed `.gz` sidecars with `Content-Encoding: gzip` and handles `If-None-Match` 304 responses for text and WebAssembly assets.

Pushes to `main` build and deploy `dist/` to GitHub Pages via `.github/workflows/pages.yml`. Pushing a `v*` tag triggers `.github/workflows/release.yml`, which attaches `hyprland-inspector-<tag>-dist.tar.gz`, `inspector.erofs`, `waybar.tar.gz`, and `SHA256SUMS.txt` to a GitHub Release.

To serve locally through Tailscale on port 8446, set `INSPECTOR_TAILNET_ORIGIN` to the Serve origin and `INSPECTOR_TAILNET_LOGIN` to the allowed login. Run `bun run serve` and use the existing loopback route.

```nu
tailscale serve --https=8446 http://127.0.0.1:4173
```

## Checks

```nu
bun test
bun run typecheck
bun run build
```
