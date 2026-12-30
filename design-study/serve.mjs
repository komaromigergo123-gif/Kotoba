import { build, preview } from 'vite';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('.', import.meta.url));
const config = {
  root,
  configFile: false,
  envFile: false,
  base: './',
  build: { outDir: 'dist', rollupOptions: { input: [root + 'index.html', root + 'app.html'] } },
  preview: { host: '127.0.0.1', port: 5260, strictPort: true },
};
await build(config);
if (!process.argv.includes('--build')) {
  const server = await preview(config);
  server.printUrls();
}
