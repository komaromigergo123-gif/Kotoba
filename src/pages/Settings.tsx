import { PackSettings } from '../guided/PackSettings';
import { ShortcutSettings } from '../practice/ShortcutSettings';
import { SyncSettings } from '../sync/SyncSettings';
import { AppSettings } from '../pwa/AppSettings';
import { BackupSettings } from '../backup/BackupSettings';
import { withBackupLock } from '../backup/lock';
import { useShortcutLabel } from '../practice/shortcuts';
import { PronunciationSettings } from '../pronunciation/PronunciationSettings';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, Upload, ShieldCheck, HardDrive } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Field, ActionDialog } from '../components/ui';
import { ConfirmDialog, useConfirm } from '../components/ConfirmDialog';
import { db, initialize } from '../db/database';
import { freshGeneration } from '../study/generation';
import { restoreBackup } from '../backup/snapshot';
import { download } from '../transfer/download';
import { exportVocabulary } from '../transfer/files';
import { prepareFullBackup, readBackupFile } from '../backup/capacity';
import { installStarter } from '../domain/starter';
import { installContextExamples } from '../domain/contextExamples';
import { inputCategories, type ReadingDisplay } from '../domain/models';
import {
  furiganaModeLabels,
  furiganaModes,
  useFuriganaMode,
  writeFuriganaMode,
  type FuriganaMode,
} from '../furigana/mode';

const furiganaModeHints: Record<FuriganaMode, string> = {
  'on-demand': 'Hover, tap or focus a word in a sentence to show its reading.',
  unlearned: 'Readings of fully learned words stay hidden until you hover or tap them.',
  always: 'Every reading in a sentence is shown.',
};
export function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const furiganaMode = useFuriganaMode();
  const sections = [
    ['appearance', 'Appearance'],
    ['learning', 'Learning'],
    ['audio', 'Audio'],
    ['keyboard', 'Keyboard'],
    ['data', 'Data & backups'],
    ['account', 'Account'],
    ['app', 'Application'],
  ] as const;
  const section = sections.some(([id]) => id === params.get('section'))
    ? params.get('section')!
    : 'appearance';
  const key = useShortcutLabel();
  const { settings, run, notify } = useApp();
  const [persistent, setPersistent] = useState<boolean | null>(null);
  const [confirmRestore, restoreConfirmation] = useConfirm();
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
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {sections.map(([id, label]) => (
            <Button
              key={id}
              variant="ghost"
              aria-pressed={section === id}
              onClick={() => setParams({ section: id })}
            >
              {label}
            </Button>
          ))}
        </nav>
        <div className="settings-content" key={section}>
          {section === 'appearance' && (
            <section className="panel stack">
              <h2>Appearance</h2>
              <Field label="Theme">
                <select
                  value={settings.theme}
                  onChange={(e) =>
                    run(() =>
                      db.settings.update('user', {
                        theme: e.target.value as typeof settings.theme,
                      }),
                    )
                  }
                >
                  <option value="dark">Dark</option>
                  <option value="light">Light</option>
                  <option value="system">System</option>
                </select>
              </Field>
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
            </section>
          )}
          {section === 'app' && <AppSettings />}
          {section === 'learning' && (
            <>
              <div className="settings-group">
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
                  <Field label="Practice objective">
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
                  <Field label="Reading display">
                    <select
                      value={
                        settings.config.readingDisplay ?? settings.readingDisplay ?? 'introductions'
                      }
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
                      <option value="introductions">Introductions only</option>
                      <option value="always">Always, where allowed</option>
                    </select>
                  </Field>
                  <p className="muted">
                    {key('reading') || 'Show reading'} shows eligible readings.
                  </p>
                  <Field label="Sentence furigana">
                    <select
                      value={furiganaMode}
                      onChange={(e) => writeFuriganaMode(e.target.value as FuriganaMode)}
                    >
                      {furiganaModes.map((mode) => (
                        <option key={mode} value={mode}>
                          {furiganaModeLabels[mode]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <p className="muted">{furiganaModeHints[furiganaMode]} Saved on this device.</p>
                </section>
                <section className="panel stack">
                  <h2>Japanese input</h2>
                  <p className="muted">
                    Romaji → kana. Lowercase for hiragana, uppercase for katakana. Use your system
                    IME for kanji.
                  </p>
                  {inputCategories
                    .filter((category) => category !== 'production')
                    .map((category) => (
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
                        {category === 'reading' ? 'Reading answers' : 'Sentence completion'}
                      </label>
                    ))}
                </section>
              </div>
              <PackSettings />
            </>
          )}
          {section === 'audio' && <PronunciationSettings />}
          {section === 'keyboard' && <ShortcutSettings />}
          {section === 'data' && (
            <>
              <div className="settings-group">
                <section className="panel stack">
                  <h2>
                    <ShieldCheck size={20} />
                    Download & restore
                  </h2>
                  <p>Full backups include your library, progress and preferences.</p>
                  <Button
                    onClick={() =>
                      run(async () =>
                        download(
                          (await prepareFullBackup()).text,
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
                            const backup = await readBackupFile(f);
                            await confirmRestore({
                              title: 'Restore this backup?',
                              message: `This backup contains ${backup.words.length} words, ${backup.sessions.length} sessions, and ${backup.attempts.length} attempts.`,
                              confirmLabel: 'Replace data & restore',
                              destructive: true,
                              children: (
                                <p className="error">
                                  Restoring replaces all current application data. The complete
                                  backup has been validated before this step. If synchronization is
                                  connected, this replacement also synchronizes.
                                </p>
                              ),
                              action: async () => {
                                await restoreBackup(backup);
                                notify('Backup restored.');
                              },
                            });
                          });
                        e.target.value = '';
                      }}
                    />
                  </label>
                </section>
                <BackupSettings />
              </div>
              <div className="settings-group">
                <section className="panel stack">
                  <h2>
                    <HardDrive size={18} />
                    Browser storage
                  </h2>
                  <p>
                    {persistent === true
                      ? 'Persistent storage granted.'
                      : persistent === false
                        ? 'Storage may be cleared when this device runs low on space.'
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
                    Clearing site data removes this browser’s library. Keep a backup.
                  </p>
                </section>
                <section className="panel stack">
                  <h2>Import & starter content</h2>
                  <p>Import CSV or XLSX from Vocabulary.</p>
                  <Button
                    variant="secondary"
                    onClick={() => run(() => exportVocabulary('xlsx', true))}
                  >
                    Download Excel template
                  </Button>
                  <ActionDialog title="Vocabulary import format" label="Import format">
                    <p>
                      Required: japanese, reading, meanings. Optional: id, accepted_japanese, tags,
                      packs, notes, source, readings.
                    </p>
                    <p>
                      meanings, accepted_japanese, tags, packs, and readings use JSON arrays:
                      ["water","drinking water"]. Packs use names. Preserve stable IDs when updating
                      existing words. Rows without IDs are conservatively checked for duplicates;
                      you choose whether to skip, update, or create a distinct entry.
                    </p>
                    <p>
                      Sentences worksheet: id, japanese, translation, vocabulary_ids (JSON array),
                      segments (JSON array of objects with text, blank, acceptedAnswers), tiles
                      (JSON string array). Blank segmentation is always explicit.
                    </p>
                    <p>
                      Limits: 10 MB, 10,000 vocabulary rows. XLSX formulas are rejected. CSV exports
                      prefix formula-like cells with an apostrophe; importing removes that
                      protective prefix. All content is plain text.
                    </p>
                  </ActionDialog>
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
                    Deletes this browser’s library and progress. If sync is connected, it also
                    replaces the synchronized library. Download a backup first.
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
            </>
          )}
          {section === 'account' && <SyncSettings />}
        </div>
      </div>
      {restoreConfirmation}
      <ConfirmDialog
        open={reset}
        title="Delete all local data?"
        message="This cannot be undone without a backup. Type RESET to confirm."
        confirmLabel="Delete everything"
        destructive
        confirmDisabled={confirmation !== 'RESET'}
        onCancel={() => setReset(false)}
        onConfirm={() =>
          run(async () => {
            await withBackupLock(() =>
              db.transaction('rw', db.tables, async () => {
                for (const table of db.tables)
                  if (table.name !== 'deviceState') await table.clear();
                await db.deviceState.filter((row) => !row.key.startsWith('sync-')).delete();
                // A full replacement starts a fresh study-time ledger generation (A37).
                await db.metadata.put(freshGeneration());
              }),
            );
            await initialize();
            setReset(false);
            notify('Application data reset.');
          })
        }
      >
        <input
          aria-label="Reset confirmation"
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
        />
      </ConfirmDialog>
    </>
  );
}
