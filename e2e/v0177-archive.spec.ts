import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { test, expect, readTable } from './fixtures';

for (const phone of [true, false])
  for (const theme of ['dark', 'light']) {
    test(`pack ZIP review, cancellation and repeated import on ${phone ? 'phone' : 'desktop'} in ${theme}`, async ({
      page,
    }) => {
      const size = phone ? { width: 360, height: 800 } : { width: 1280, height: 880 };
      await page.setViewportSize(size);
      const shot = async (name: string) => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          size.width,
        );
        await page.screenshot({ path: `artifacts/v0177/${size.width}-${theme}-${name}.png` });
      };
      await page.goto('/');
      await page.getByRole('button', { name: 'Add starter collection', exact: true }).click();
      await expect.poll(async () => (await readTable(page, 'words')).length).toBeGreaterThan(0);
      await page.evaluate(
        (theme) =>
          new Promise<void>((resolve, reject) => {
            const request = indexedDB.open('kotoba');
            request.onsuccess = () => {
              const db = request.result;
              const tx = db.transaction(['folders', 'packs', 'settings'], 'readwrite');
              const settings = tx.objectStore('settings');
              const get = settings.get('user');
              get.onsuccess = () => settings.put({ ...get.result, theme });
              tx.objectStore('folders').add({ id: 'course', name: 'Japanese lessons' });
              const packs = tx.objectStore('packs');
              const all = packs.getAll();
              all.onsuccess = () => {
                packs.put({ ...all.result[0], folderId: 'course' });
                if (all.result.length < 2)
                  packs.put({ id: 'extra', name: 'Extra', description: '', starter: false });
              };
              tx.oncomplete = () => {
                db.close();
                resolve();
              };
              tx.onabort = () => reject(tx.error);
            };
          }),
        theme,
      );
      await page.goto('/packs/folders/course');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const dialog = page.getByRole('dialog');
      await button('Export folder').waitFor();
      await shot('folder');
      await button('Export folder').click();
      await expect(dialog.getByLabel('Packs to export')).toHaveValue('folder');
      await expect(dialog.getByText('Download ZIP · 1 pack')).toBeVisible();
      await button('Cancel').click();
      await button('Export').click();
      await expect(dialog.getByLabel('Packs to export')).toHaveValue('all');
      await expect(dialog.getByLabel('Include hidden notes')).not.toBeChecked();
      await dialog.getByLabel('Packs to export').selectOption('selected');
      const choices = dialog.locator('.archive-list input');
      await choices.nth(0).check();
      await choices.nth(1).check();
      await shot('export');
      const downloading = page.waitForEvent('download');
      await button('Download ZIP · 2 packs').click();
      const file = await downloading;
      const buffer = await readFile(await file.path());
      const before = await readTable(page, 'words');
      const packs = await readTable(page, 'packs');
      const upload = async (content: Buffer = buffer) => {
        await button('Import').click();
        await dialog.getByLabel('Import file', { exact: true }).setInputFiles({
          name: file.suggestedFilename(),
          mimeType: 'application/zip',
          buffer: content,
        });
        await expect(dialog.getByLabel('Destination', { exact: true })).toHaveValue('archive');
        await expect(dialog).toContainText('Japanese lessons');
      };
      await upload();
      await shot('review');
      await button('Review words').click();
      await expect(dialog.locator('.import-outcome')).toBeVisible();
      await shot('words');
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      expect(await readTable(page, 'words')).toEqual(before);
      await upload();
      await button('Import 1 file').click();
      await expect(button('Done')).toBeVisible();
      await expect(dialog).not.toContainText('Failed');
      expect(await readTable(page, 'packs')).toHaveLength(packs.length);
      expect(await readTable(page, 'words')).toHaveLength(before.length);
      await button('Done').click();

      // The same ZIP, corrected and zipped again by another tool: the words are updated in place.
      const zip = await JSZip.loadAsync(buffer);
      const path = Object.keys(zip.files).find((name) => /^Japanese-lessons\/.+json$/.test(name))!;
      const pack = JSON.parse(await zip.file(path)!.async('string'));
      const [meaning] = pack.vocabulary[0].meanings;
      meaning.acceptedAnswers = [...(meaning.acceptedAnswers ?? []), 'a corrected answer'];
      meaning.examples = [
        ...(meaning.examples ?? []),
        {
          japanese: `${pack.vocabulary[0].japanese}です。`,
          translation: 'A corrected example.',
          targetSurface: pack.vocabulary[0].japanese,
        },
      ];
      zip.file(path, JSON.stringify(pack));
      const examples = await readTable(page, 'examples');
      await upload(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      await expect(dialog).toContainText('1 updated');
      await button('Review words').click();
      await dialog.getByLabel('Filter pack preview').selectOption('update');
      await expect(dialog.locator('.import-corrections')).toContainText('A corrected example.');
      await dialog.locator('.import-corrections').scrollIntoViewIfNeeded();
      await shot('corrections');
      await button('Save choices').click();
      await button('Import 1 file').click();
      await expect(dialog).toContainText('Imported');
      await button('Done').click();
      const corrected = await readTable(page, 'words');
      const ids = (rows: unknown[]) => rows.map((row) => (row as { id: string }).id);
      expect(ids(corrected)).toEqual(ids(before));
      expect(JSON.stringify(corrected)).toContain('a corrected answer');
      expect(await readTable(page, 'examples')).toHaveLength(examples.length + 1);
      await button('Import').click();
      await button('Undo import').click();
      await button('Undo import').last().click();
      await expect.poll(() => readTable(page, 'words')).toEqual(before);
      expect(await readTable(page, 'examples')).toHaveLength(examples.length);
      await page.goto('/settings?section=app');
      await button('Start measuring').click();
      await button('Stop measuring').scrollIntoViewIfNeeded();
      await shot('diagnostics');
    });
  }
