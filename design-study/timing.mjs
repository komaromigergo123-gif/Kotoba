// First observer callback with the next state in the DOM. Excludes painting, storage and sync.
import { chromium } from 'playwright';
const browser = await chromium.launch({
  executablePath: process.env.KOTOBA_TEST_CHROMIUM || undefined,
});
for (const design of 'ABCD') {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const client = await page.context().newCDPSession(page);
  await client.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto('http://127.0.0.1:5260/app.html?screen=exercise&kind=ja&design=' + design);
  await page.waitForSelector('.choices button');
  const sample = await page.evaluate(async () => {
    await document.fonts.ready;
    const wait = () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const time = (from, to) =>
      new Promise((resolve) => {
        const o = new MutationObserver(() => {
          if (document.querySelector(to)) {
            o.disconnect();
            resolve(performance.now() - t);
          }
        });
        o.observe(document.body, { subtree: true, childList: true });
        const t = performance.now();
        document.querySelector(from).click();
      });
    const grade = [],
      advance = [];
    for (let i = 0; i < 32; i++) {
      await wait();
      const a = await time('.choices button:nth-child(2)', '.verdict');
      await wait();
      const b = await time('.responses .primary', '#response');
      await wait();
      await time('.responses .row button:first-child', '.choices');
      if (i >= 2) {
        grade.push(a);
        advance.push(b);
      }
    }
    return [grade, advance].map((arr) => {
      arr.sort((a, b) => a - b);
      return { median: ((arr[14] + arr[15]) / 2).toFixed(1), p95: arr[28].toFixed(1) };
    });
  });
  console.log(design, sample);
  await page.close();
}
await browser.close();
