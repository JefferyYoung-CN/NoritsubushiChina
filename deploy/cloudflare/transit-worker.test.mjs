import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { afterEach, test } from 'node:test';
import worker from './transit-worker.mjs';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const clientKey = randomBytes(32);
const env = {
  ALLOWED_ORIGIN: 'https://site.example.test',
  UPSTREAM_ORIGIN: 'https://api.example.test',
  TRANSIT_SIGNING_KEY: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  TRANSIT_CLIENT_KEY: clientKey.toString('base64'),
};
const catalog = '/internal/transit/catalog';
const search = '/internal/transit/vehicles/search';
const ip = '192.0.2.1';
const hash = body => createHash('sha256').update(body).digest('hex');
const asset = '/internal/transit/application-input/reduced-' + hash('{}') + '.json';
const originalFetch = globalThis.fetch;
const pending = [];
afterEach(async () => {
  globalThis.fetch = originalFetch;
  delete globalThis.caches;
  await Promise.all(pending.splice(0));
});

function run(path, { bindings, headers, body, method, origin = env.ALLOWED_ORIGIN } = {}) {
  const request = new Request(origin + path, { method: method ?? (body ? 'POST' : 'GET'), body,
    headers: { 'CF-Connecting-IP': ip, ...(body ? { Origin: origin, 'Content-Type': 'application/json' } : {}), ...headers } });
  return worker.fetch(request, { ...env, ...bindings }, { waitUntil: task => pending.push(task) });
}

test('missing or malformed origins and secrets fail closed before a cache lookup', async () => {
  let reads = 0;
  globalThis.caches = { default: { async match() { reads++; return new Response('{}'); } } };
  for (const name of Object.keys(env)) {
    for (const value of [undefined, 'invalid']) {
      assert.equal((await run(asset, { bindings: { [name]: value } })).status, 503);
    }
  }
  for (const value of ['http://api.example.test', env.UPSTREAM_ORIGIN + '/path', 'https://user@api.example.test']) {
    assert.equal((await run(asset, { bindings: { UPSTREAM_ORIGIN: value } })).status, 503);
  }
  for (const size of [31, 33]) {
    const bindings = { TRANSIT_CLIENT_KEY: randomBytes(size).toString('base64') };
    assert.equal((await run(asset, { bindings })).status, 503);
  }
  assert.equal(reads, 0);
});

test('delegates site assets and denies unknown internal paths and methods', async () => {
  const bindings = { ASSETS: { fetch: request => new Response(request.url) } };
  assert.equal(await (await run('/index.html', { bindings })).text(), env.ALLOWED_ORIGIN + '/index.html');
  for (const path of ['/internal/other', search, catalog + '?a', asset + '#part', asset.replace('reduced', 'vehicles')]) {
    assert.equal((await run(path)).status, 404);
  }
  assert.equal((await run(catalog, { method: 'HEAD' })).status, 404);
  assert.equal((await run(asset, { body: '{}' })).status, 404);
});

test('rejects mismatched hosts, cross-origin and cross-site requests', async () => {
  assert.equal((await run(catalog, { origin: env.UPSTREAM_ORIGIN })).status, 403);
  assert.equal((await run(catalog, { headers: { Origin: env.UPSTREAM_ORIGIN } })).status, 403);
  assert.equal((await run(search, { body: '{}', headers: { 'Sec-Fetch-Site': 'same-site' } })).status, 403);
});

test('accepts only bounded UTF-8 JSON for vehicle queries', async () => {
  assert.equal((await run(search, { body: '{}', headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await run(search, { body: '"'+ '字'.repeat(1365) + '"' })).status, 413);
  assert.equal((await run(search, { body: new Uint8Array([34, 255, 34]) })).status, 400);
  assert.equal((await run(search, { body: '{' })).status, 400);
});

test('rejects redirects and all other non-200 upstream responses', async () => {
  for (const status of [302, 206, 500]) {
    let redirect;
    globalThis.fetch = async (_, options) => {
      redirect = options.redirect;
      return new Response('upstream', { status, headers: { Location: env.ALLOWED_ORIGIN } });
    };
    const response = await run(catalog);
    assert.equal(redirect, 'manual');
    assert.equal(response.status, 502);
    assert.equal(response.headers.get('Location'), null);
  }
});

async function verifyRequest(sent, method, path, body, address) {
  assert.equal(sent.url, env.UPSTREAM_ORIGIN + path);
  assert.equal(sent.method, method);
  assert.equal(await sent.text(), body);
  const expected = ['x-transit-client', 'x-transit-signature', 'x-transit-time'];
  if (method === 'POST') {
    expected.unshift('content-type');
    assert.equal(sent.headers.get('content-type'), 'application/json');
  }
  assert.deepEqual([...sent.headers.keys()].sort(), expected);
  const time = sent.headers.get('x-transit-time');
  assert.match(time, /^\d{13}$/);
  const day = new Date(Number(time)).toISOString().slice(0, 10);
  const client = createHmac('sha256', clientKey).update('transit-client\n' + day + '\n' + address).digest('hex');
  assert.equal(sent.headers.get('x-transit-client'), client);
  const signature = sent.headers.get('x-transit-signature');
  assert.match(signature, /^[A-Za-z0-9+/]{86}==$/);
  const message = Buffer.from([time, client, method, path, body].join('\n'));
  assert.ok(verify(null, message, publicKey, Buffer.from(signature, 'base64')));
}

test('signs catalogue and all asset GET paths with an empty body and missing IP fallback', async () => {
  let sent;
  globalThis.fetch = async (url, options) => {
    sent = new Request(url, options);
    return new Response('{}');
  };
  const kinds = ['envelope', 'reduced', 'coordinates', 'section-geometry', 'reduced-coordinates', 'reduced-section-geometry'];
  for (const path of [catalog, ...kinds.map(kind => asset.replace('reduced', kind))]) {
    const response = await worker.fetch(new Request(env.ALLOWED_ORIGIN + path), env);
    assert.equal(response.status, 200);
    await verifyRequest(sent, 'GET', path, '', 'unknown');
  }
});

test('signs and forwards normalized vehicle JSON and strips browser credentials', async () => {
  let sent;
  globalThis.fetch = async (url, options) => {
    sent = new Request(url, options);
    return new Response('{}', { headers: { 'Set-Cookie': 'example=1' } });
  };
  const body = ' { "query" : "示例", "n": 1.0 }\n';
  for (const path of [search, '/internal/transit/vehicles/resolve']) {
    const response = await run(path, { body, headers: { Cookie: 'example=1', Authorization: 'example' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('Set-Cookie'), null);
    await verifyRequest(sent, 'POST', path, '{"query":"示例","n":1}', ip);
  }
});

test('only digest-verified immutable files enter the edge cache', async () => {
  const stored = new Map();
  globalThis.caches = { default: {
    async match(key) { return stored.get(key.url)?.clone(); },
    async put(key, value) { stored.set(key.url, value); },
  } };
  let calls = 0;
  globalThis.fetch = async () => new Response(++calls === 1 ? 'bad' : '{}');
  assert.equal((await run(asset)).status, 502);
  assert.equal(stored.size, 0);
  assert.equal((await run(catalog)).headers.get('Cache-Control'), 'no-store');
  assert.equal(stored.size, 0);
  assert.match((await run(asset)).headers.get('Cache-Control'), /immutable/);
  assert.equal(await (await run(asset)).text(), '{}');
  assert.equal(calls, 3);
  assert.equal((await run(asset, { bindings: { TRANSIT_CLIENT_KEY: undefined } })).status, 503);
});
