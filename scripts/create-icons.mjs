// Render the outlined Japanese glyph, never a platform-dependent text fallback.
import { chromium } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const svg = await readFile(new URL('../public/icon.svg', import.meta.url), 'utf8');
await writeFile(new URL('../public/favicon.svg', import.meta.url), svg);
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const [size, file] of [
    [192, 'icon-192.png'],
    [512, 'icon-512.png'],
    [192, 'icon-maskable-192.png'],
    [512, 'icon-maskable-512.png'],
    [180, 'apple-touch-icon.png'],
    [32, 'favicon-32.png'],
  ]) {
    const page = await browser.newPage({
      viewport: { width: size, height: size },
      deviceScaleFactor: 1,
    });
    await page.setContent(
      `<style>html,body{margin:0;width:100%;height:100%}svg{display:block;width:100%;height:100%}</style>${svg}`,
    );
    await page.screenshot({ path: fileURLToPath(new URL(`../public/${file}`, import.meta.url)) });
    await page.close();
  }
} finally {
  await browser.close();
}
