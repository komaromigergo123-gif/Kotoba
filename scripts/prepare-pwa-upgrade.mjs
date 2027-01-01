// Build historical sources without checking out or modifying the working branch.
import { execFileSync } from 'node:child_process';
import { mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { loadEnv } from 'vite';
const workspace = process.cwd();
const historicalBuilds = {
  v0180: [['v0180-base', 'fcc2b41']],
  // Production v0.17.7 → the current working tree (the issue #27 candidate).
  v0177: [['v0177-base', '39401af']],
  v0176: [['v0176-base', 'df5a879']],
  v0175: [['v0175-base', '6f754fc']],
  v0174: [['v0174-base', 'f5fb179']],
  v0173: [['v0173-base', '94aabec']],
  // Production v0.17.2 → the current working tree (the v0.17.3 candidate).
  v0172: [['v0172-base', '2fdb0a6']],
  // Production v0.17.1 → the current working tree (the v0.17.2 candidate).
  v0171: [['v0171-base', '8d78543']],
  // Production v0.17.0 → the current working tree (the v0.17.1 candidate).
  v0170: [['v0170-base', 'afbd3e3']],
  // Production v0.16.9 → the current working tree.
  v0169: [['v0169-base', '77b30e7']],
  // Production v0.14.8 → the current working tree (the v0.14.9 candidate).
  v0148: [['v0148-base', 'e9431a0']],
  v0146: [['v0146-base', 'bab98ec']],
  // Production v0.13.5 → the current working tree (the v0.14.0 release candidate).
  v0135: [['v0135-base', '3c66075']],
  v0110: [['v0102-base', '4947847']],
  v0101: [['v0100-base', '94dd6d6']],
  v0100: [['v092-base', '8845418']],
  v091: [['v090-base', 'v0.9.0']],
  v090: [['v081', '124f38c']],
  v080: [['v073', 'ecde453']],
};
const release = Object.keys(historicalBuilds).find((name) =>
  process.argv.includes(`--${name}-only`),
);
const publicConfig = loadEnv('production', workspace, 'VITE_');
const env = { ...process.env, ...publicConfig, VITE_BASE_PATH: '/Kotoba/' };
const builds = release
  ? historicalBuilds[release]
  : [
      ['v051', 'eca6708'],
      ['v052', 'd74e785'],
      ['v053', '483dbc5'],
    ];
for (const [name, ref] of process.argv.includes('--current-only') ? [] : builds) {
  const root = path.resolve('artifacts/upgrade', name);
  await mkdir(root, { recursive: true });
  const archive = execFileSync('git', ['archive', '--format=tar', ref], {
    maxBuffer: 64 * 1024 * 1024,
  });
  execFileSync('tar', ['-xf', '-', '-C', root], { input: archive });
  // Since v0.14.9 a source file names the analyzer's WebAssembly by its node_modules path.
  await symlink(path.join(workspace, 'node_modules'), path.join(root, 'node_modules')).catch(
    (error) => {
      if (error.code !== 'EEXIST') throw error;
    },
  );
  execFileSync(process.execPath, [path.join(workspace, 'node_modules/vite/bin/vite.js'), 'build'], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
}
// Vite is called directly below, so include the same public dictionary files as npm run build.
execFileSync(process.execPath, ['--experimental-strip-types', 'scripts/dictionary.mjs'], {
  stdio: 'inherit',
});
execFileSync(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    'build',
    '--outDir',
    path.join('artifacts/upgrade', release ?? 'current'),
  ],
  { env, stdio: 'inherit' },
);
console.log(
  `Historical and current /Kotoba/ builds ready. Run node scripts/test-pwa-upgrade.mjs${release ? ` --${release}-only` : ''}.`,
);
