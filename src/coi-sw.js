const IMMUTABLE_CACHE = 'hyprland-inspector-immutable-v1';
const prunedByCategory = new Map();
let cachePromise;

function openImmutableCache() {
  return (cachePromise ??= caches.open(IMMUTABLE_CACHE).catch(() => {
    cachePromise = undefined;
    return null;
  }));
}

function classifyImmutable(pathname) {
  let match;
  if ((match = /\/guest\/([a-f0-9]{64})\/inspector\.erofs$/.exec(pathname))) return { category: 'erofs', hash: match[1] };
  if ((match = /\/unkernel\/kernel-smp-([a-f0-9]{64})\.wasm\.gz$/.exec(pathname))) return { category: 'kernel-smp', hash: match[1] };
  if ((match = /\/unkernel\/kernel-up-([a-f0-9]{64})\.wasm\.gz$/.exec(pathname))) return { category: 'kernel-up', hash: match[1] };
  if ((match = /\/unkernel\/([a-f0-9]{16})\/(web\.mjs|_chunks\/core\.mjs|virgl\.mjs|virgl\.wasm)$/.exec(pathname))) {
    return { category: 'unkernel-sdk:' + match[2], hash: match[1] };
  }
  if ((match = /\/guest\/waybar\/([a-f0-9]{64})\/waybar\.tar\.gz$/.exec(pathname))) return { category: 'waybar', hash: match[1] };
  if ((match = /\/guest\/preview-config\.([a-f0-9]{16})\.lua$/.exec(pathname))) return { category: 'prelude', hash: match[1] };
  if ((match = /\/main\.([a-f0-9]{16})\.js$/.exec(pathname))) return { category: 'main-js', hash: match[1] };
  if ((match = /\/style\.([a-f0-9]{16})\.css$/.exec(pathname))) return { category: 'style-css', hash: match[1] };
  return null;
}

async function pruneStaleCategory(cache, category, keepPathname) {
  if (prunedByCategory.get(category) === keepPathname) return;
  prunedByCategory.set(category, keepPathname);
  const keys = await cache.keys();
  await Promise.all(keys.map(req => {
    const reqUrl = new URL(req.url);
    const info = classifyImmutable(reqUrl.pathname);
    if (info && info.category === category && reqUrl.pathname !== keepPathname) {
      return cache.delete(req);
    }
  }));
}

function normalizeErofsHeaders(sourceHeaders, hash) {
  const headers = new Headers(sourceHeaders);
  // Pin ETag to the content-addressed EROFS SHA so mixed cached/live ranges stay validator-compatible across deploys.
  headers.set('ETag', `"${hash}"`);
  headers.delete('Last-Modified');
  return headers;
}

async function handleImmutableRange(event, request, url, info, range) {
  const cacheKey = `${url.origin}${url.pathname}?__range=${encodeURIComponent(range)}`;
  const cache = await openImmutableCache();
  if (cache) {
    const hit = await cache.match(cacheKey, { ignoreVary: true }).catch(() => null);
    if (hit) {
      return new Response(hit.body, {
        status: 206,
        statusText: 'Partial Content',
        headers: normalizeErofsHeaders(hit.headers, info.hash),
      });
    }
  }
  const response = await fetch(request);
  if (response.status !== 206) return response;
  const headers = normalizeErofsHeaders(response.headers, info.hash);
  if (cache && response.body) {
    const [forClient, forCache] = response.body.tee();
    event.waitUntil((async () => {
      try {
        await cache.put(cacheKey, new Response(forCache, { status: 200, statusText: 'OK', headers }));
        await pruneStaleCategory(cache, info.category, url.pathname);
      } catch {
        // Ignore storage quota errors; streaming continues normally.
      }
    })());
    return new Response(forClient, { status: 206, statusText: 'Partial Content', headers });
  }
  return new Response(response.body, { status: 206, statusText: 'Partial Content', headers });
}

async function handleImmutableFull(event, request, url, info) {
  const cache = await openImmutableCache();
  if (cache) {
    const hit = await cache.match(url.href, { ignoreVary: true }).catch(() => null);
    if (hit) return hit;
  }
  const response = await fetch(request);
  if (cache && response.status === 200 && response.type === 'basic') {
    const copy = response.clone();
    event.waitUntil((async () => {
      try {
        await cache.put(url.href, copy);
        await pruneStaleCategory(cache, info.category, url.pathname);
      } catch {
        // Ignore storage quota errors.
      }
    })());
  }
  return response;
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith('hyprland-inspector-immutable-') && name !== IMMUTABLE_CACHE)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate' || request.destination === 'worker' || request.destination === 'sharedworker') {
    event.respondWith(
      fetch(request).then(response => {
        if (response.status === 0 || response.type === 'opaqueredirect') return response;
        const headers = new Headers(response.headers);
        headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
        headers.set('Cross-Origin-Opener-Policy', 'same-origin');
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      }),
    );
    return;
  }

  if (request.method !== 'GET') return;
  const info = classifyImmutable(url.pathname);
  if (!info) return;

  const range = request.headers.get('range');
  if (info.category === 'erofs') {
    if (!range) return;
    event.respondWith(handleImmutableRange(event, request, url, info, range));
    return;
  }
  if (!range) {
    event.respondWith(handleImmutableFull(event, request, url, info));
  }
});
