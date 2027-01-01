const assetPath = /^\/internal\/transit\/application-input\/(?:envelope|reduced|(?:reduced-)?(?:coordinates|section-geometry))-([0-9a-f]{64})\.json$/;
const vehiclePath = /^\/internal\/transit\/vehicles\/(?:search|resolve)$/;
const encoder = new TextEncoder();
const limit = 4096;

function reject(status) {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

function validOrigin(value) {
  if (typeof value !== 'string' || !value.startsWith('https://')) return false;
  try { return new URL(value).origin === value; } catch { return false; }
}

function decodeKey(value) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

async function importKeys(env) {
  const client = decodeKey(env.TRANSIT_CLIENT_KEY);
  if (client.length !== 32) throw new Error('Invalid client key');
  const [signingKey, clientKey] = await Promise.all([
    crypto.subtle.importKey('pkcs8', decodeKey(env.TRANSIT_SIGNING_KEY), 'Ed25519', false, ['sign']),
    crypto.subtle.importKey('raw', client, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
  ]);
  return { signingKey, clientKey };
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function digest(bytes) {
  return hex(await crypto.subtle.digest('SHA-256', bytes));
}

async function signedHeaders({ signingKey, clientKey }, ip, method, path, body) {
  const time = String(Date.now());
  const day = new Date(Number(time)).toISOString().slice(0, 10);
  const input = encoder.encode('transit-client\n' + day + '\n' + ip);
  const client = hex(await crypto.subtle.sign('HMAC', clientKey, input));
  // GET signs an empty final field, including the preceding newline.
  const message = [time, client, method, path, body ?? ''].join('\n');
  const signature = await crypto.subtle.sign('Ed25519', signingKey, encoder.encode(message));
  return {
    'x-transit-time': time,
    'x-transit-client': client,
    'x-transit-signature': btoa(String.fromCharCode(...new Uint8Array(signature))),
    ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
  };
}

async function readJson(request) {
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?$/i.test(request.headers.get('Content-Type') ?? '')) {
    return reject(415);
  }
  if (Number(request.headers.get('Content-Length')) > limit) return reject(413);
  if (!request.body) return reject(400);
  // Bound the actual stream even if Content-Length is absent or inaccurate.
  const reader = request.body.getReader();
  const buffer = new Uint8Array(limit);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > limit) {
        void reader.cancel().catch(() => {});
        return reject(413);
      }
      buffer.set(value, offset);
      offset += value.length;
    }
    const bytes = buffer.subarray(0, offset);
    return JSON.stringify(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  } catch {
    return reject(400);
  } finally {
    reader.releaseLock();
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (!path.startsWith('/internal/')) return env.ASSETS.fetch(request);
    const { ALLOWED_ORIGIN: allowed, UPSTREAM_ORIGIN: upstream } = env;
    if (!validOrigin(allowed) || !validOrigin(upstream) || allowed === upstream) return reject(503);
    const { method, headers } = request;
    const assetHash = assetPath.exec(path)?.[1];
    const get = method === 'GET' && (path === '/internal/transit/catalog' || assetHash);
    const post = method === 'POST' && vehiclePath.test(path);
    if ((!get && !post) || /[?#]/.test(request.url)) return reject(404);
    const origin = headers.get('Origin');
    const site = headers.get('Sec-Fetch-Site');
    if (url.origin !== allowed || ((post || origin !== null) && origin !== allowed) ||
        (site !== null && site !== 'same-origin')) return reject(403);

    const body = post ? await readJson(request) : undefined;
    if (body instanceof Response) return body;
    // Revoking either secret must also disable access to previously cached files.
    let keys;
    try { keys = await importKeys(env); } catch { return reject(503); }
    const cache = assetHash && globalThis.caches?.default;
    const cacheKey = new Request(url.href);
    if (cache) {
      const hit = await cache.match(cacheKey).catch(() => undefined);
      if (hit?.status === 200) return hit;
    }
    const ip = headers.get('CF-Connecting-IP') ?? 'unknown';
    const signed = await signedHeaders(keys, ip, method, path, body);
    const timeout = AbortSignal.timeout(10_000);
    try {
      const response = await fetch(upstream + path, {
        method, body, headers: signed, redirect: 'manual', signal: timeout, cache: 'no-store',
      });
      if (response.status !== 200) {
        void response.body?.cancel().catch(() => {});
        return reject(502);
      }
      const bytes = await response.arrayBuffer();
      if (assetHash && await digest(bytes) !== assetHash) return reject(502);
      const result = new Response(bytes, { headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': assetHash ? 'public, max-age=31536000, immutable' : 'no-store',
      } });
      if (cache) ctx.waitUntil(cache.put(cacheKey, result.clone()).catch(() => {}));
      return result;
    } catch {
      return reject(timeout.aborted ? 504 : 502);
    }
  },
};
