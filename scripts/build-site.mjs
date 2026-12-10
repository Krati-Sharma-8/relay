import { mkdir, readFile, readdir, writeFile, copyFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';

const client = spawnSync('npm', ['run', 'build'], { stdio: 'inherit' });
if (client.status !== 0) process.exit(client.status ?? 1);

const files = ['index.html', 'relay.svg', ...(await readdir('dist/assets')).map(file => `assets/${file}`)];
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const assets = Object.fromEntries(await Promise.all(files.map(async file => [
  file === 'index.html' ? '/' : `/${file}`, {
    body: await readFile(`dist/${file}`, 'utf8'), type: types[extname(file)],
    cache: file.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  },
])));
await build({
  stdin: {
    contents: `
      import relay from './server/index.ts';
      const assets = ${JSON.stringify(assets)};
      export default {
        fetch(request, env, ctx) {
          const path = new URL(request.url).pathname;
          if (path.startsWith('/api/')) {
            return relay.fetch(request, { ...env, AUTH_MODE: 'site', PROVIDER_MODE: 'connected' }, ctx);
          }
          const asset = Object.hasOwn(assets, path) ? assets[path] : null;
          if (!asset || !['GET','HEAD'].includes(request.method)) return new Response('Not found', { status: 404 });
          return new Response(request.method === 'HEAD' ? null : asset.body, {
            headers: { 'Content-Type': asset.type, 'Cache-Control': asset.cache, 'X-Content-Type-Options': 'nosniff' },
          });
        },
      };
    `,
    resolveDir: resolve('.'), loader: 'ts',
  },
  bundle: true, platform: 'browser', format: 'esm', minify: true, target: 'es2022', outfile: 'dist/server/index.js',
});
await mkdir('dist/.openai', { recursive: true });
await copyFile('.openai/hosting.json', 'dist/.openai/hosting.json');
await mkdir('dist/drizzle/meta', { recursive: true });
const migrations = (await readdir('migrations')).filter(file => file.endsWith('.sql')).sort();
for (const migration of migrations) {
  const sql = await readFile(`migrations/${migration}`, 'utf8');
  await writeFile(`dist/drizzle/${migration}`, sql.replace(/;\n(?=\S)/g, ';\n--> statement-breakpoint\n'));
}
await writeFile('dist/drizzle/meta/_journal.json', JSON.stringify({
  version: '7', dialect: 'sqlite',
  entries: migrations.map((file, idx) => ({ idx, version: '6', when: 1_780_000_000_000 + idx, tag: file.slice(0, -4), breakpoints: true })),
}));
console.log('Built hosted Relay Worker and database migrations.');
