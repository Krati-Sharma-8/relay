import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const state = mkdtempSync(join(tmpdir(), 'relay-test-'));
const wrangler = join('node_modules', '.bin', 'wrangler');
const options = { stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } };
const build = spawnSync('npm', ['run', 'build'], options);
const migrations = build.status === 0 && spawnSync(wrangler, ['d1', 'migrations', 'apply', 'relay', '--local', '--persist-to', state], options);
if (!migrations || migrations.status !== 0) {
  rmSync(state, { recursive: true, force: true });
  process.exit(1);
}
const server = spawn(wrangler, ['dev', '--local', '--port', '4173', '--persist-to', state,
  '--var', 'ALLOW_FIXTURE_OWNER:true', '--var', 'OWNER_ACCESS_TOKEN:relay-test-account', '--var', 'MAX_CONCURRENT_RUNS:3',
  '--var', 'SECRETS_KEY:cmVsYXktbG9jYWwtZml4dHVyZS1rZXktMzJiLXNhZmU='], options);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));
server.on('exit', code => {
  rmSync(state, { recursive: true, force: true });
  process.exit(code ?? 0);
});
