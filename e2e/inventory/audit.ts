// Shared measurement for the UI inventory (see docs/visual-baseline/README.md).
// Records a screenshot and layout metrics for one rendered screen of a synthetic profile.
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

export const out = process.env.KOTOBA_INVENTORY_OUT ?? 'artifacts/ui-inventory';
const only = process.env.KOTOBA_INVENTORY_ONLY
  ? new RegExp(process.env.KOTOBA_INVENTORY_ONLY)
  : null;

export type Device = 'phone' | 'short' | 'desktop';
export const devices: Record<
  Device,
  { viewport: { width: number; height: number }; isMobile?: boolean; hasTouch?: boolean }
> = {
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  short: { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 1000 } },
};

export interface Entry {
  screen: string;
  screenshot: string;
  overflowX: boolean;
  fontSizes: number[];
  textBelow12px: string[];
  touchTargetsBelow44px: string[];
  overlappingTargets: string[];
  brokenWords: string[];
  dimmedEnabled: string[];
  unnamedButtons: number;
  classes: string[];
}

/** Collects entries of one test into its own file; scripts/inspect-browser.mjs merges them. */
export class Recorder {
  entries: Entry[] = [];
  errors: string[] = [];
  missing: string[] = [];
  constructor(
    readonly id: string,
    readonly device: Device,
    readonly theme: 'dark' | 'light',
  ) {}
  wants(name: string) {
    return !only || only.test(`${this.device}/${this.theme}/${name}`);
  }
  watch(page: Page) {
    page.on('pageerror', (e) => this.errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') this.errors.push(m.text());
    });
  }
  async audit(page: Page, name: string, { fullPage = true } = {}) {
    if (!this.wants(name)) return;
    await page.waitForTimeout(200);
    await page.evaluate(() => document.fonts.ready);
    // Sentence furigana (D22) settles before capture, so screens do not depend on load timing.
    await page
      .locator(".sentence-text[data-furigana='pending']")
      .first()
      .waitFor({ state: 'detached', timeout: 15000 })
      .catch(() => undefined);
    mkdirSync(out, { recursive: true });
    const file = `${out}/${this.device}-${this.theme}-${name}.png`;
    await page.screenshot({ path: file, fullPage, animations: 'disabled', caret: 'hide' });
    const metrics = await page.evaluate(measure, this.device !== 'desktop');
    this.entries.push({
      screen: `${this.device}/${this.theme}/${name}`,
      screenshot: file,
      ...metrics,
    });
  }
  save() {
    mkdirSync(`${out}/entries`, { recursive: true });
    writeFileSync(
      `${out}/entries/${this.id}.json`,
      JSON.stringify(
        { entries: this.entries, errors: this.errors, missing: this.missing },
        null,
        2,
      ),
    );
  }
}

// Runs in the page. Kept self-contained: Playwright serializes the function source.
function measure(touch: boolean) {
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    // Content of a closed disclosure keeps a layout box but is not rendered (v0.16.0).
    const rendered = !('checkVisibility' in el) || el.checkVisibility();
    return (
      r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && rendered
    );
  };
  const label = (el: Element) =>
    (el.getAttribute('aria-label') ?? el.textContent ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 30);
  const describe = (el: Element) => {
    const r = el.getBoundingClientRect();
    return `${el.tagName.toLowerCase()} "${label(el)}" ${Math.round(r.width)}x${Math.round(r.height)}`;
  };
  // Inside an open modal dialog only the dialog is interactive.
  const scope: Element =
    document.querySelector('[role=dialog], [role=alertdialog]') ?? document.body;
  const sizes = new Map<number, number>();
  const tiny: string[] = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el)) continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
    if (!own) continue;
    const size = parseFloat(getComputedStyle(el).fontSize);
    sizes.set(size, (sizes.get(size) ?? 0) + 1);
    if (size < 12) tiny.push(`${el.tagName.toLowerCase()}.${el.className}`.slice(0, 60));
  }
  const interactive = [
    ...scope.querySelectorAll(
      'button, a[href], select, input:not([type=hidden]), textarea, [role=button]',
    ),
  ].filter(visible);
  // A control's usable area includes an enclosing label (checkboxes, radios).
  const hitArea = (el: Element) => {
    const own = el.getBoundingClientRect();
    if (!(el instanceof HTMLInputElement) || !el.labels?.length) return own;
    // A label that encloses or directly accompanies the control extends its usable area.
    const area = [own, ...[...el.labels].map((l) => l.getBoundingClientRect())];
    const box = (r: DOMRect) => ({ top: r.top, left: r.left, bottom: r.bottom, right: r.right });
    const near = area.filter((r) => Math.abs(r.top - own.top) < 48).map(box);
    const top = Math.min(...near.map((r) => r.top)),
      bottom = Math.max(...near.map((r) => r.bottom));
    const left = Math.min(...near.map((r) => r.left)),
      right = Math.max(...near.map((r) => r.right));
    return { width: right - left, height: bottom - top } as DOMRect;
  };
  const small: string[] = [];
  if (touch)
    for (const el of interactive) {
      const r = hitArea(el);
      if (r.height < 44 || r.width < 44) small.push(describe(el));
    }
  // Overlapping hit areas of distinct, non-nested controls risk activating the wrong one.
  const overlapping: string[] = [];
  const fixed = (el: Element) => {
    for (let n: Element | null = el; n; n = n.parentElement)
      if (['fixed', 'sticky'].includes(getComputedStyle(n).position)) return true;
    return false;
  };
  const rects = interactive.map((el) => [el, el.getBoundingClientRect()] as const);
  for (let i = 0; i < rects.length; i++)
    for (let j = i + 1; j < rects.length; j++) {
      const [a, ra] = rects[i],
        [b, rb] = rects[j];
      if (a.contains(b) || b.contains(a)) continue;
      // Content scrolling beneath fixed navigation or controls is not an overlap.
      if (fixed(a) !== fixed(b)) continue;
      if (a.closest('label') && a.closest('label') === b.closest('label')) continue;
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (w > 1 && h > 1) overlapping.push(`${describe(a)} × ${describe(b)}`);
    }
  // Words split across lines inside control labels (e.g. "Appearanc / e").
  const broken: string[] = [];
  for (const el of scope.querySelectorAll('button, a[href], [role=button], [role=tab]')) {
    if (!visible(el)) continue;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? '';
      for (const match of text.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index!);
        range.setEnd(node, match.index! + match[0].length);
        const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
        // Unbroken authored strings longer than a line must wrap anywhere.
        if (lines.size > 1 && match[0].length <= 24)
          broken.push(`"${match[0]}" in ${describe(el)}`);
      }
    }
  }
  // Enabled actions must not look disabled.
  const dimmed: string[] = [];
  for (const el of interactive) {
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') continue;
    let opacity = 1;
    for (let n: Element | null = el; n; n = n.parentElement)
      opacity *= parseFloat(getComputedStyle(n).opacity);
    if (opacity > 0 && opacity < 0.7) dimmed.push(`${describe(el)} opacity ${opacity.toFixed(2)}`);
  }
  const classes = new Set<string>();
  for (const el of document.querySelectorAll('[class]'))
    for (const c of el.classList) classes.add(c);
  return {
    overflowX: document.documentElement.scrollWidth > innerWidth + 1,
    fontSizes: [...sizes.keys()].sort((a, b) => a - b),
    textBelow12px: [...new Set(tiny)],
    touchTargetsBelow44px: [...new Set(small)],
    overlappingTargets: [...new Set(overlapping)],
    brokenWords: [...new Set(broken)],
    dimmedEnabled: [...new Set(dimmed)],
    unnamedButtons: [...document.querySelectorAll('button')].filter(
      (b) => visible(b) && !(b.getAttribute('aria-label') || b.textContent!.trim()),
    ).length,
    classes: [...classes].sort(),
  };
}
