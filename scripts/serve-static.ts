import { join } from 'node:path';

const host = '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const dist = process.env.INSPECTOR_BUILD_DIR || join(import.meta.dir, '../dist');
const origin = process.env.INSPECTOR_TAILNET_ORIGIN && new URL(process.env.INSPECTOR_TAILNET_ORIGIN);
const login = process.env.INSPECTOR_TAILNET_LOGIN;
if (Boolean(origin) !== Boolean(login)) throw new Error('Set both tailnet origin and login to serve this build through Tailscale.');

const assets = new Set([
  'index.html', 'main.js', 'style.css', 'wallpaper.jpg', 'THIRD-PARTY-NOTICES.txt',
  'unkernel/web.mjs', 'unkernel/_chunks/core.mjs', 'unkernel/virgl.mjs', 'unkernel/virgl.wasm',
  'guest/preview-config.lua',
]);
const guestStatusBarAsset = /^guest\/status-bars\/[a-f0-9]{64}\/[a-z0-9-]+\.tar\.gz$/;
const guestAsset = /^guest\/[a-f0-9]{64}\/(?:debian\.erofs|inspector\.ext4|boot-[a-f0-9]{64}\.gz)$/;
const kernelAsset = /^unkernel\/kernel-[a-f0-9]{64}\.wasm\.gz$/;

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
    const immutable = guestAsset.test(name) || guestStatusBarAsset.test(name) || kernelAsset.test(name);
    if (!immutable && !assets.has(name)) return new Response(null, { status: 404 });
    const file = Bun.file(join(dist, name));
    if (!await file.exists()) return new Response(null, { status: 404 });
    const response = new Headers({
      'Accept-Ranges': 'bytes',
      'Cache-Control': immutable ? 'private, max-age=31536000, immutable' : 'private, no-cache',
      'Content-Type': name.endsWith('.mjs') ? 'text/javascript' : file.type,
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'ETag': `"${immutable ? name : `${file.size}-${file.lastModified}`}"`,
    });
    let body: Blob = file;
    let status = 200;

    const range = headers.get('range');
    if (range !== null) {
      const bytes = /^bytes=(\d+)-(\d*)$/.exec(range);
      const start = bytes ? Number(bytes[1]) : file.size;
      const end = bytes?.[2] ? Math.min(Number(bytes[2]), file.size - 1) : file.size - 1;
      if (start > end) {
        response.set('Content-Range', `bytes */${file.size}`);
        return new Response(null, { status: 416, headers: response });
      }
      body = file.slice(start, end + 1);
      status = 206;
      response.set('Content-Range', `bytes ${start}-${end}/${file.size}`);
    }
    response.set('Content-Length', String(body.size));
    return new Response(request.method === 'HEAD' ? null : body, { status, headers: response });
  },
});
