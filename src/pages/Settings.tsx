import { PackSettings } from '../guided/PackSettings';
import { ShortcutSettings } from '../practice/ShortcutSettings';
import { ChatGPTSettings } from '../generation/GeneratePack';
import { SyncSettings } from '../sync/SyncSettings';
import { InstallSettings } from '../pwa/InstallSettings';
import { BackupSettings } from '../backup/BackupSettings';
import { withBackupLock } from '../backup/lock';
import { useShortcutLabel } from '../practice/shortcuts';
import { PronunciationSettings } from '../pronunciation/PronunciationSettings';
import { useEffect, useState } from 'react';
import { Download, Upload, ShieldCheck, HardDrive } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Field, Dialog } from '../components/ui';
import { db, initialize } from '../db/database';
import {
  createBackup,
  restoreBackup,
  validateBackup,
  download,
  exportVocabulary,
  type Backup,
} from '../transfer/files';
import { installStarter } from '../domain/starter';
import { installContextExamples } from '../domain/contextExamples';
import { inputCategories, type ReadingDisplay } from '../domain/models';
export function SettingsPage() {
  const key = useShortcutLabel();
  const { settings, run, notify } = useApp();
  const [persistent, setPersistent] = useState<boolean | null>(null);
  const [backup, setBackup] = useState<Backup | null>(null);
  const [reset, setReset] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  useEffect(() => {
    void navigator.storage?.persisted?.().then(setPersistent);
  }, []);
  return (
    <>
      <div className="page-heading">
        <h1>Settings</h1>
      </div>
      <p className="muted">Kotoba v0.7.2</p>
      <div className="settings-grid">
        <div className="settings-column">
          <SyncSettings />
          <PackSettings />
          <section className="panel stack">
            <h2>Practice preferences</h2>
            <Field label="Session length">
              <input
                type="number"
                min={1}
                max={100}
                value={settings.config.count}
                onChange={(e) =>
                  void run(() =>
                    db.settings.update('user', {
                      config: {
                        ...settings.config,
                        count: Math.max(1, Math.min(100, Number(e.target.value) || 20)),
                      },
                    }),
                  )
                }
              />
            </Field>
            <Field label="Learning objective">
              <select
                value={settings.config.objective ?? 'balanced'}
                onChange={(e) =>
                  void run(() =>
                    db.settings.update('user', {
                      config: {
                        ...settings.config,
                        objective: e.target.value as typeof settings.config.objective,
                      },
                    }),
                  )
                }
              >
                <option value="balanced">Balanced</option>
                <option value="comprehension">Comprehension</option>
                <option value="production">Production</option>
              </select>
            </Field>
          </section>
          <ChatGPTSettings />
          <InstallSettings />
          <PronunciationSettings />
        </div>
        <div className="settings-column">
          <ShortcutSettings />
          <BackupSettings />
          <section className="panel stack">
            <h2>Look & feel</h2>
            <Field label="Theme">
              <select
                value={settings.theme}
                onChange={(e) =>
                  run(() =>
                    db.settings.update('user', { theme: e.target.value as typeof settings.theme }),
                  )
                }
              >
                <option value="dark">Dark</option>
                <option value="light">Light</option>
                <option value="system">System</option>
              </select>
            </Field>
            <Field label="Reading display">
              <select
                value={settings.config.readingDisplay ?? settings.readingDisplay ?? 'introductions'}
                onChange={(e) =>
                  run(() =>
                    db.settings.update('user', {
                      readingDisplay: e.target.value as ReadingDisplay,
                      config: {
                        ...settings.config,
                        readingDisplay: e.target.value as ReadingDisplay,
                      },
                    }),
                  )
                }
              >
                <option value="hidden">Hidden until requested</option>
                <option value="introductions">Show during new-word introductions only</option>
                <option value="always">Always show where appropriate</option>
              </select>
            </Field>
            <p className="muted">
              {key('reading') || 'The reading control'} shows the current reading when appropriate.
              Reading recall and protected assessments never expose it before submission. Feedback
              includes readings.
            </p>
            <h3>Built-in Japanese input</h3>
            <p className="muted">
              Offline WanaKana conversion: lowercase hiragana, uppercase katakana. Kana only; use
              your system IME for kanji. The あ / A toggle remembers each answer category.
            </p>
            {inputCategories.map((category) => (
              <label className="check-line" key={category}>
                <input
                  type="checkbox"
                  checked={settings.kanaInput?.[category] ?? true}
                  onChange={(e) =>
                    run(() =>
                      db.settings.update('user', {
                        kanaInput: {
                          production: settings.kanaInput?.production ?? true,
                          reading: settings.kanaInput?.reading ?? true,
                          completion: settings.kanaInput?.completion ?? true,
                          [category]: e.target.checked,
                        },
                      }),
                    )
                  }
                />
                Convert romaji in{' '}
                {category === 'production'
                  ? 'Japanese production'
                  : category === 'reading'
                    ? 'reading recall'
                    : 'sentence completion'}
              </label>
            ))}
            <label className="check-line">
              <input
                type="checkbox"
                checked={settings.animations}
                onChange={(e) =>
                  run(() => db.settings.update('user', { animations: e.target.checked }))
                }
              />
              Subtle animations
            </label>
            <p className="muted">Your system’s reduced motion preference is always respected.</p>
          </section>
          <section className="panel stack">
            <h2>
              <ShieldCheck size={20} />
              Your local data
            </h2>
            <p>
              Backups include vocabulary, packs, guided learning progress, examples, sessions,
              answers, and preferences. Store a copy somewhere safe.
            </p>
            <Button
              onClick={() =>
                run(async () =>
                  download(
                    JSON.stringify(await createBackup(), null, 2),
                    `kotoba-backup-${new Date().toISOString().slice(0, 10)}.json`,
                    'application/json',
                  ),
                )
              }
            >
              <Download size={16} />
              Download full backup
            </Button>
            <label className="file-button">
              <Upload size={16} />
              Choose backup to restore
              <input
                aria-label="Restore backup file"
                type="file"
                accept=".json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f)
                    void run(async () => {
                      if (f.size > 50 * 1024 * 1024) throw new Error('Backup exceeds 50 MB.');
                      setBackup(validateBackup(JSON.parse(await f.text())));
                    });
                  e.target.value = '';
                }}
              />
            </label>
            <hr />
            <h3>
              <HardDrive size={18} />
              Browser storage
            </h3>
            <p>
              {persistent === true
                ? 'Persistent storage granted.'
                : persistent === false
                  ? 'Storage is currently best effort. Your browser may clear it under storage pressure.'
                  : 'Persistent storage status is unavailable in this browser.'}
            </p>
            <Button
              variant="secondary"
              onClick={() =>
                run(async () => {
                  if (!navigator.storage?.persist) {
                    notify('Your browser does not support persistent storage requests.');
                    return;
                  }
                  const granted = await navigator.storage.persist();
                  setPersistent(granted);
                  notify(
                    granted
                      ? 'Persistent storage granted.'
                      : 'The browser did not grant persistent storage. Keep regular backups.',
                  );
                })
              }
            >
              Request persistent storage
            </Button>
            <p className="muted">
              Storage belongs to http://127.0.0.1:4173 and this browser profile. Clearing site data
              removes it.
            </p>
          </section>
          <section className="panel stack">
            <h2>Bring your own words</h2>
            <p>
              Import UTF-8 CSV or XLSX from Vocabulary. Download the template for all column
              definitions and optional sentence examples.
            </p>
            <Button variant="secondary" onClick={() => run(() => exportVocabulary('xlsx', true))}>
              Download Excel template
            </Button>
            <details>
              <summary>Vocabulary format</summary>
              <p>
                Required: japanese, reading, meanings. Optional: id, accepted_japanese,
                part_of_speech, jlpt (N1–N5), tags, packs, notes, source, readings.
              </p>
              <p>
                meanings, accepted_japanese, tags, packs, and readings use JSON arrays:
                ["water","drinking water"]. Packs use names. Preserve stable IDs when updating
                existing words. Rows without IDs are conservatively checked for duplicates; you
                choose whether to skip, update, or create a distinct entry.
              </p>
              <p>
                Sentences worksheet: id, japanese, translation, vocabulary_ids (JSON array),
                segments (JSON array of objects with text, blank, acceptedAnswers), tiles (JSON
                string array). Blank segmentation is always explicit.
              </p>
              <p>
                Limits: 10 MB, 10,000 vocabulary rows. XLSX formulas are rejected. CSV exports
                prefix formula-like cells with an apostrophe; importing removes that protective
                prefix. All content is plain text.
              </p>
            </details>
            <Button
              variant="ghost"
              onClick={() =>
                run(async () => {
                  await installStarter();
                  notify(
                    'Starter collection added. Existing starter words and all progress preserved.',
                  );
                })
              }
            >
              Add optional starter collection · 60 words
            </Button>
            <Button variant="ghost" onClick={() => run(installContextExamples)}>
              Add optional contextual examples
            </Button>
          </section>
          <section className="panel stack danger-panel">
            <h2>Reset application</h2>
            <p>
              Remove every word, session, answer, and preference from this browser. Download a
              backup first if you want to keep them. When synchronization is connected, this reset
              also replaces the synchronized library.
            </p>
            <Button
              variant="destructive"
              onClick={() => {
                setReset(true);
                setConfirmation('');
              }}
            >
              Reset all application data
            </Button>
          </section>
        </div>
      </div>
      <Dialog open={!!backup} onOpenChange={() => setBackup(null)} title="Restore this backup?">
        {backup && (
          <>
            <p>
              This backup contains {backup.words.length} words, {backup.sessions.length} sessions,
              and {backup.attempts.length} attempts.
            </p>
            <p className="error">
              Restoring replaces all current application data. The complete backup has been
              validated before this step. If synchronization is connected, this replacement also
              synchronizes.
            </p>
            <div className="dialog-actions">
              <Button variant="secondary" onClick={() => setBackup(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={() =>
                  run(async () => {
                    await restoreBackup(backup);
                    setBackup(null);
                    notify('Backup restored.');
                  })
                }
              >
                Replace data & restore
              </Button>
            </div>
          </>
        )}
      </Dialog>
      <Dialog open={reset} onOpenChange={setReset} title="Delete all local data?">
        <p>This cannot be undone without a backup. Type RESET to confirm.</p>
        <input
          aria-label="Reset confirmation"
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
        />
        <div className="dialog-actions">
          <Button variant="secondary" onClick={() => setReset(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={confirmation !== 'RESET'}
            onClick={() =>
              run(async () => {
                await withBackupLock(() =>
                  db.transaction('rw', db.tables, async () => {
                    for (const table of db.tables)
                      if (table.name !== 'deviceState') await table.clear();
                    await db.deviceState.filter((row) => !row.key.startsWith('sync-')).delete();
                  }),
                );
                await initialize();
                setReset(false);
                notify('Application data reset.');
              })
            }
          >
            Delete everything
          </Button>
        </div>
      </Dialog>
    </>
  );
}
