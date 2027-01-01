import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build, normalizePath } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const web = join(root, 'apps/web');
const deploy = join(root, 'deploy/cloudflare');
const outDir = join(deploy, 'site');
const { values } = parseArgs({ options: { env: { type: 'string' } } });
if (values.env !== undefined && !['dev', 'production'].includes(values.env)) {
  throw new Error('Expected --env dev|production');
}
const environment = (values.env ?? process.env.VITE_APP_ENV) === 'production' ? 'production' : 'dev';
const config = environment === 'production' ? 'wrangler.prod.json' : 'wrangler.dev.json';
const { vars } = JSON.parse(await readFile(join(deploy, config), 'utf8'));
const indexable = process.env.VITE_INDEXABLE === 'true';
Object.assign(process.env, {
  VITE_APP_ENV: environment,
  VITE_API_BASE_URL: process.env.VITE_API_BASE_URL ?? vars.UPSTREAM_ORIGIN,
  VITE_INDEXABLE: String(indexable),
  VITE_TRANSIT_PILOT: '1',
});

// Never inherit a different data root for a public deployment.
execFileSync(process.execPath, ['tools/prepare-web-assets.mjs', '--data-root', 'demo'], { cwd: root, stdio: 'inherit' });
for (const dir of [join(root, 'deploy'), deploy, outDir]) {
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error('Refusing a linked or invalid output directory');
}
// Keep generated imports resolvable without embedding demo identities in the client bundle.
const generated = normalizePath(join(web, '.generated'));
await build({
  root: web,
  plugins: [{
    name: 'cloudflare-empty-metadata',
    enforce: 'pre',
    load(id) {
      if (id === generated + '/input-asset.ts') return 'export const inputAssets = [], vehicleAsset = null;';
      if (id === generated + '/reviewed-mapping.ts') return 'export const reviewedMapping = {};';
    },
  }],
  build: { outDir, emptyOutDir: true, copyPublicDir: false },
});

const entries = await readdir(outDir, { withFileTypes: true });
if (entries.length !== 3 || !entries.some(entry => entry.name === 'assets' && entry.isDirectory()) ||
    !['index.html', 'robots.txt'].every(name => entries.some(entry => entry.name === name && entry.isFile()))) {
  throw new Error('Unexpected Cloudflare site contents');
}
const files = await readdir(join(outDir, 'assets'), { withFileTypes: true, recursive: true });
if (!files.length || files.some(file => file.name === 'application-input' || !(file.isDirectory() || file.isFile()))) {
  throw new Error('Invalid Cloudflare assets');
}
for (const file of files.filter(file => file.name.endsWith('.js'))) {
  const code = await readFile(join(file.parentPath, file.name), 'utf8');
  if (/application-input\/(?:envelope|reduced)-[a-f0-9]{64}\.json/.test(code)) {
    throw new Error('Unexpected static transit manifest in client bundle');
  }
}
const html = await readFile(join(outDir, 'index.html'), 'utf8');
const robots = await readFile(join(outDir, 'robots.txt'), 'utf8');
if (!html.includes(`<meta name="robots" content="${indexable ? 'index, follow' : 'noindex, nofollow'}"`) ||
    robots !== `User-agent: *\n${indexable ? 'Allow' : 'Disallow'}: /\n`) {
  throw new Error('Unexpected indexing policy');
}
console.log(`Verified ${environment} site: index.html, robots.txt, assets/ (${files.length} entries), indexable=${indexable}`);
