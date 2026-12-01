import { join } from 'node:path';

const host = '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const dist = process.env.INSPECTOR_BUILD_DIR || join(import.meta.dir, '../dist');
const origin = process.env.INSPECTOR_TAILNET_ORIGIN && new URL(process.env.INSPECTOR_TAILNET_ORIGIN);
const login = process.env.INSPECTOR_TAILNET_LOGIN;
if (Boolean(origin) !== Boolean(login)) throw new Error('Set both tailnet origin and login to serve this build through Tailscale.');

const mutableAssets = new Set([
  'index.html', 'manifest.webmanifest', 'icon.svg', 'coi-sw.js', 'THIRD-PARTY-NOTICES.txt',
  'unkernel/web.mjs', 'unkernel/_chunks/core.mjs', 'unkernel/virgl.mjs', 'unkernel/virgl.wasm',
]);
const immutableAsset = /^(?:main\.[a-f0-9]{16}\.js|style\.[a-f0-9]{16}\.css|guest\/preview-config\.[a-f0-9]{16}\.lua|guest\/[a-f0-9]{64}\/inspector\.erofs|guest\/waybar\/[a-f0-9]{64}\/waybar\.tar\.gz|unkernel\/kernel-(?:smp|up)-[a-f0-9]{64}\.wasm\.gz)$/;
const precompressed = /\.(?:html|js|mjs|css|lua|wasm|txt|svg|webmanifest)$/;

Bun.serve({
  hostname: host,
  port,
  async fetch(request, server) {
    const headers = request.headers;
    const hostname = headers.get('host');
    const forwardedHost = headers.get('x-forwarded-host');
    const forwardedProto = headers.get('x-forwarded-proto');
    const local = hostname === `${host}:${server.port}` && !forwardedHost && !forwardedProto;
    const tailnet = origin && hostname === origin.host && forwardedHost === hostname && forwardedProto === 'https'
      && headers.get('tailscale-user-login') === login;
    if (!local && !tailnet) return new Response('Open this page from the allowed Tailscale account.', { status: 403 });
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }

    const name = new URL(request.url).pathname.slice(1) || 'index.html';
    const immutable = immutableAsset.test(name);
    if (!immutable && !mutableAssets.has(name)) return new Response(null, { status: 404 });

    const file = Bun.file(join(dist, name));
    if (!await file.exists()) return new Response(null, { status: 404 });

    const acceptsGzip = (headers.get('accept-encoding') ?? '').includes('gzip');
    const canGzip = precompressed.test(name);
    const gz = acceptsGzip && canGzip ? Bun.file(join(dist, name + '.gz')) : null;
    const useGzip = gz !== null && await gz.exists();
    const etag = `"${immutable ? name : `${file.size}-${file.lastModified}`}${useGzip ? '-gz' : ''}"`;
    const response = new Headers({
      'Accept-Ranges': 'bytes',
      'Cache-Control': immutable ? 'private, max-age=31536000, immutable' : 'private, no-cache',
      'Content-Type': name.endsWith('.mjs') ? 'text/javascript;charset=utf-8'
        : name.endsWith('.webmanifest') ? 'application/manifest+json;charset=utf-8'
        : file.type,
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'ETag': etag,
    });
    if (canGzip) response.set('Vary', 'Accept-Encoding');

    const range = headers.get('range');
    if (range === null && headers.get('if-none-match') === etag) {
      return new Response(null, { status: 304, headers: response });
    }

    if (range !== null) {
      const bytes = /^bytes=(\d+)-(\d*)$/.exec(range);
      const start = bytes ? Number(bytes[1]) : file.size;
      const end = bytes?.[2] ? Math.min(Number(bytes[2]), file.size - 1) : file.size - 1;
      if (start > end) {
        response.set('Content-Range', `bytes */${file.size}`);
        return new Response(null, { status: 416, headers: response });
      }
      const slice = file.slice(start, end + 1);
      response.set('Content-Range', `bytes ${start}-${end}/${file.size}`);
      response.set('Content-Length', String(slice.size));
      return new Response(request.method === 'HEAD' ? null : slice, { status: 206, headers: response });
    }

    const body: Blob = useGzip && gz ? gz : file;
    if (useGzip) response.set('Content-Encoding', 'gzip');
    response.set('Content-Length', String(body.size));
    return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers: response });
  },
});
