import { test as base } from '@playwright/test';
export { expect, chromium } from '@playwright/test';
export type { Page, BrowserContext, TestInfo, Locator } from '@playwright/test';
export const test = base.extend({
  context: async ({ context }, use) => {
    await context.route('**/functions/v1/japanese-audio', (route) =>
      route.fulfill({ status: 503, body: 'Mocked audio unavailable' }),
    );
    await context.addInitScript(() => {
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: {
          getVoices: () => [],
          speak: () => {},
          cancel: () => {},
          pause: () => {},
          resume: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
        },
      });
      HTMLMediaElement.prototype.play = async function () {};
      HTMLMediaElement.prototype.pause = function () {};
    });
    await use(context);
  },
});
