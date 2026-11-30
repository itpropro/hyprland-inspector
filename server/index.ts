import { join } from 'node:path';
import type { Server, ServerWebSocket } from 'bun';
import { readAppearance, record } from '../src/appearance';
import { readPreviewSource } from '../src/config';
import { readHardwareAction, readHardwareBindings } from '../src/hardware';
import { mobileNativeOutput, outputBounds, readNativeLaunchMode, readNativeOutput, type NativeOutput } from '../src/native-settings';
import { currentInstance, inspectCurrent } from './current';
import { readGreeterSource } from './greeter-config';
import { createNative } from './native';

const hostname = '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const dist = join(import.meta.dir, '../dist');
const staticFiles: Record<string, string> = {
  '/': 'index.html', '/index.html': 'index.html', '/main.js': 'main.js', '/style.css': 'style.css',
  '/wallpaper.jpg': 'wallpaper.jpg', '/wland.wasm': 'wland.wasm',
  '/THIRD-PARTY-NOTICES.txt': 'THIRD-PARTY-NOTICES.txt',
};

let shareUrl: string | undefined;
if (process.env.INSPECTOR_SHARE_URL) {
  const url = new URL(process.env.INSPECTOR_SHARE_URL);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('INSPECTOR_SHARE_URL must be an HTTP(S) URL.');
  }
  shareUrl = url.href;
}

const tailnetOrigin = process.env.INSPECTOR_TAILNET_ORIGIN
  ? new URL(process.env.INSPECTOR_TAILNET_ORIGIN)
  : undefined;
const tailnetLogin = process.env.INSPECTOR_TAILNET_LOGIN;
if (tailnetOrigin || tailnetLogin) {
  if (!tailnetOrigin || !tailnetLogin || tailnetOrigin.protocol !== 'https:'
    || !tailnetOrigin.hostname.endsWith('.ts.net') || tailnetOrigin.href !== tailnetOrigin.origin + '/') {
    throw new Error('Set INSPECTOR_TAILNET_ORIGIN to the HTTPS Serve origin and INSPECTOR_TAILNET_LOGIN to its allowed Tailscale login.');
  }
}

const capability = await createNative().then(
  (native) => ({ native, reason: '' }),
  (error: unknown) => ({ native: undefined, reason: errorMessage(error) }),
);
const { native, reason } = capability;
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'The inspector could not complete the request.';
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers });
}

interface Connection { id: string; upstream?: WebSocket; ready: boolean; compressFrames: boolean }
let active: ServerWebSocket<Connection> | undefined;
let operations = Promise.resolve();

function compactOutput(output: NativeOutput) {
  return output.width * output.height <= mobileNativeOutput.width * mobileNativeOutput.height;
}

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = operations.then(operation);
  operations = result.then(() => {}, () => {});
  return result;
}

let server: Server<Connection>;
try {
  server = Bun.serve<Connection>({
    hostname, port,
    async fetch(request, server) {
      const host = request.headers.get('host');
      const localHost = `${hostname}:${server.port}`;
      const forwardedHost = request.headers.get('x-forwarded-host');
      const forwardedProto = request.headers.get('x-forwarded-proto');
      let allowedOrigin: string;
      if (host === localHost && forwardedHost === null && forwardedProto === null) {
        allowedOrigin = `http://${localHost}`;
      } else if (tailnetOrigin && host === tailnetOrigin.host && forwardedHost === host
        && request.headers.get('tailscale-user-login') === tailnetLogin && forwardedProto === 'https') {
        // Serve replaces identity headers before forwarding to the loopback listener.
        allowedOrigin = tailnetOrigin.origin;
      } else {
        return new Response('Open this preview from a device signed in to the allowed Tailscale account.', { status: 403 });
      }
      const url = new URL(request.url);
      const { pathname } = url;
      const sameOrigin = request.headers.get('origin') === allowedOrigin;
      const method = request.method;

      if (pathname === '/ws' && method === 'GET') {
        const id = url.searchParams.get('id') ?? '';
        if (!sameOrigin || !native || !/^[0-9a-f-]{36}$/.test(id)) return new Response(null, { status: 403 });
        if (server.upgrade(request, { data: { id, ready: false, compressFrames: false } })) return;
        return new Response('WebSocket upgrade failed.', { status: 400 });
      }

      if (method === 'GET') {
        if (pathname === '/api/status') {
          const current = await currentInstance().then(() => true, () => false);
          return json({
            local: true, current, native: Boolean(native), launchModes: native?.launchModes ?? [],
            greeter: native?.greeterAvailable ?? false, reason, shareUrl,
          });
        }
        if (pathname === '/api/current') {
          try {
            return json(await inspectCurrent());
          } catch (error) {
            return json({ error: errorMessage(error) }, 409);
          }
        }
        if (pathname === '/favicon.ico') return new Response(null, { status: 204 });
        if (Object.hasOwn(staticFiles, pathname)) {
          return new Response(Bun.file(join(dist, staticFiles[pathname]!)), { headers });
        }
      }

      if (method === 'POST' && pathname === '/api/greeter/check') {
        if (!sameOrigin || !native?.greeterAvailable) return json({ error: 'The greeter preview is unavailable.' }, 403);
        try {
          const source = readGreeterSource(await request.json());
          if (!source) return json({ error: 'Use at most 32 KiB of TOML and 4 KiB for the command.' }, 400);
          await serialize(() => native.checkGreeter(source));
          return json({ ok: true });
        } catch (error) {
          return json({ error: errorMessage(error) }, 400);
        }
      }

      if (method === 'POST' && ['/api/start', '/api/appearance', '/api/output', '/api/hardware', '/api/terminal',
        '/api/lock', '/api/unlock', '/api/greeter', '/api/greeter/close'].includes(pathname)) {
        if (!sameOrigin || !native) return json({ error: 'Open the inspector directly to use the native preview.' }, 403);
        const id = request.headers.get('x-inspector-session');
        if (!id || !active?.data.ready || active.data.id !== id) {
          return json({ error: 'The browser is disconnected from wland.' }, 409);
        }
        try {
          return await serialize(async () => {
            if (active?.data.id !== id || !active.data.ready) {
              return json({ error: 'The browser is disconnected from wland.' }, 409);
            }
            if (pathname === '/api/terminal') {
              native.terminal();
            } else if (pathname === '/api/lock') {
              await native.lock();
            } else if (pathname === '/api/unlock') {
              await native.unlock();
            } else if (pathname === '/api/greeter') {
              const source = readGreeterSource(await request.json());
              if (!source) return json({ error: 'Use at most 32 KiB of TOML and 4 KiB for the command.' }, 400);
              const client = active;
              await native.openGreeter(source, (greeter) => {
                if (active === client) client.sendText(JSON.stringify({ greeter }));
              });
            } else if (pathname === '/api/greeter/close') {
              await native.closeGreeter();
            } else if (pathname === '/api/output') {
              const client = active;
              const output = readNativeOutput(await request.json());
              if (!output) return json({ error: 'Choose dimensions that divide evenly by the selected scale.' }, 400);
              await native.resize(output);
              client.data.compressFrames = compactOutput(output);
            } else if (pathname === '/api/hardware') {
              const action = readHardwareAction(await request.json());
              if (!action) return json({ error: 'Invalid simulated device adjustment.' }, 400);
              native.adjustHardware(action);
            } else {
              const settings = record(await request.json());
              const appearance = readAppearance(settings?.appearance);
              const bindings = readHardwareBindings(settings?.bindings);
              if (!appearance || !bindings) return json({ error: 'Invalid preview settings.' }, 400);
              if (pathname === '/api/start') {
                const output = readNativeOutput(settings?.output);
                if (!output) return json({ error: 'Invalid preview output.' }, 400);
                const mode = readNativeLaunchMode(settings?.mode);
                if (!mode || !native.launchModes.includes(mode)) return json({ error: 'This launch mode is unavailable.' }, 400);
                const rawSource = settings?.source;
                const source = rawSource === undefined ? undefined : readPreviewSource(rawSource);
                if (rawSource !== undefined && source?.format !== 'lua') {
                  return json({ error: 'The native source must be a valid set of uploaded Lua files.' }, 400);
                }
                const client = active;
                client.data.compressFrames = compactOutput(output);
                await native.start(mode, appearance, output, bindings, (state, control) => {
                  if (active === client) client.sendText(JSON.stringify({ ...state, control }));
                }, () => {
                  if (active === client) client.close(1011, 'The nested Hyprland instance disconnected.');
                }, source, (message) => {
                  if (active === client) client.sendText(JSON.stringify(message));
                });
              } else await native.apply(appearance, bindings);
            }
            return json({ ok: true });
          });
        } catch (error) {
          return json({ error: errorMessage(error) }, 409);
        }
      }
      return new Response(null, { status: 404 });
    },
    websocket: {
      maxPayloadLength: 2 * 1024 * 1024,
      // The largest allowed output can send a whole RGBA frame in one message.
      backpressureLimit: outputBounds.maxWidth * outputBounds.maxHeight * 4 + 2 * 1024 * 1024,
      closeOnBackpressureLimit: true,
      perMessageDeflate: true,
      open(ws) {
        if (!native) {
          ws.close(1011, 'wland is unavailable');
          return;
        }
        if (active) {
          ws.close(4000, 'Another tab is using the native preview');
          return;
        }
        active = ws;
        const origin = `127.0.0.1:${native.port}`;
        const upstream = new WebSocket(`ws://${origin}/ws`, { headers: { Origin: `http://${origin}` } });
        ws.data.upstream = upstream;
        upstream.binaryType = 'arraybuffer';
        upstream.onopen = () => {
          if (active !== ws) return;
          ws.data.ready = true;
          ws.sendText('ready');
        };
        upstream.onmessage = ({ data }) => {
          if (data instanceof ArrayBuffer && ws.sendBinary(data, ws.data.compressFrames && data.byteLength >= 16 * 1024) === -1) {
            upstream.pause();
          }
        };
        upstream.onclose = (event) => ws.close(event.code === 4000 ? 4000 : 1011, 'wland disconnected');
        upstream.onerror = () => ws.close(1011, 'wland could not connect');
      },
      drain(ws) {
        ws.data.upstream?.resume();
      },
      message(ws, data) {
        if (typeof data !== 'string' && ws.data.upstream?.readyState === WebSocket.OPEN) {
          ws.data.upstream.send(data);
        }
      },
      close(ws) {
        ws.data.upstream?.resume();
        ws.data.upstream?.close();
        if (active === ws) {
          active = undefined;
          if (native) void serialize(() => native.stopDesktop()).catch(console.error);
        }
      },
    },
    maxRequestBodySize: 224 * 1024,
  });
} catch (error) {
  await native?.close();
  throw error;
}

console.log(`Hyprland Inspector is ready at ${server.url.href}`);
if (reason) console.log(reason);
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await server.stop(true);
  if (native) await serialize(() => native.close());
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void close().catch(console.error); });
}
