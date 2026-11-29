// Build historical sources without checking out or modifying the working branch.
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { loadEnv } from 'vite';
const workspace = process.cwd();
const publicConfig = loadEnv('production', workspace, 'VITE_');
const env = { ...process.env, ...publicConfig, VITE_BASE_PATH: '/Kotoba/' };
for (const [name, ref] of process.argv.includes('--current-only')
  ? []
  : [
      ['v051', 'eca6708'],
      ['v052', 'd74e785'],
      ['v053', '483dbc5'],
    ]) {
  const root = path.resolve('artifacts/upgrade', name);
  await mkdir(root, { recursive: true });
  const archive = execFileSync('git', ['archive', '--format=tar', ref], {
    maxBuffer: 64 * 1024 * 1024,
  });
  execFileSync('tar', ['-xf', '-', '-C', root], { input: archive });
  execFileSync(process.execPath, [path.join(workspace, 'node_modules/vite/bin/vite.js'), 'build'], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
}
execFileSync(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'build', '--outDir', 'artifacts/upgrade/current'],
  { env, stdio: 'inherit' },
);
console.log('Historical and current /Kotoba/ builds ready. Run node scripts/test-pwa-upgrade.mjs.');
