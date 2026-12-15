import { ShortcutSettings } from '../practice/ShortcutSettings';
import { SyncSettings } from '../sync/SyncSettings';
import { AppSettings } from '../pwa/AppSettings';
import { BackupSettings } from '../backup/BackupSettings';
import { withBackupLock } from '../backup/lock';
import { useShortcutLabel } from '../practice/shortcuts';
import { PronunciationSettings } from '../pronunciation/PronunciationSettings';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronRight, Download, Upload } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../app/context';
import { Button, Field } from '../components/ui';
import { ConfirmDialog, useConfirm } from '../components/ConfirmDialog';
import { db, initialize } from '../db/database';
import { freshGeneration } from '../study/generation';
import { restoreBackup } from '../backup/snapshot';
import { download } from '../transfer/download';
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
// Word readings beside vocabulary prompts (synchronized with the other settings).
const readingDisplays = ['hidden', 'introductions', 'always'] as const satisfies ReadingDisplay[];
const readingDisplayLabels: Record<ReadingDisplay, string> = {
  hidden: 'On demand',
  introductions: 'Introductions only',
  always: 'Always visible',
};
const readingDisplayHints: Record<ReadingDisplay, string> = {
  hidden: 'Show reading reveals a word’s reading when you need it.',
  introductions: 'Readings are shown when a word is introduced; otherwise on request.',
  always: 'Readings are shown wherever they do not give away the answer.',
};
export function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const furiganaMode = useFuriganaMode();
  // Keyboard shortcuts are mentioned only where a keyboard is likely (PA-11).
  const coarsePointer = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const sections = [
    ['appearance', 'Appearance'],
    ['learning', 'Study preferences'],
    ['audio', 'Audio'],
    ['keyboard', 'Keyboard'],
    ['data', 'Data & backups'],
    ['account', 'Account'],
    ['app', 'About Kotoba'],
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
                  <h2>Readings</h2>
                  <Field label="Word readings">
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
                      {readingDisplays.map((value) => (
                        <option key={value} value={value}>
                          {readingDisplayLabels[value]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <p className="muted">
                    {
                      readingDisplayHints[
                        settings.config.readingDisplay ?? settings.readingDisplay ?? 'introductions'
                      ]
                    }
                    {!coarsePointer && key('reading') && ` ${key('reading')} shows a reading.`}
                  </p>
                  <Field label="Sentence furigana · this device">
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
                  <p className="muted">{furiganaModeHints[furiganaMode]}</p>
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
              <PackPreferencesLink />
            </>
          )}
          {section === 'audio' && <PronunciationSettings />}
          {section === 'keyboard' && <ShortcutSettings />}
          {section === 'data' && (
            <div className="settings-single">
              {/* Backups first (v0.16.0): download, restore and what each does. */}
              <section className="panel stack">
                <h2>Backups</h2>
                <p>A full backup contains your library, progress and preferences in one file.</p>
                <div className="settings-actions">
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
                    Download backup
                  </Button>
                  <label className="file-button">
                    <Upload size={16} />
                    Restore backup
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
                </div>
                <p className="muted">
                  Restoring replaces everything on this device, and the synchronized library when
                  sync is connected. You confirm before anything changes.
                </p>
              </section>
              <details
                className="settings-advanced"
                open={settings.automaticBackups?.enabled || undefined}
              >
                <summary>Automatic backups, storage and starter content</summary>
                <div className="settings-group">
                  <BackupSettings />
                  <section className="panel stack">
                    <h2>Browser storage</h2>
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
                  {/* Import help lives in Vocabulary → Import (PA-20). */}
                  <section className="panel stack">
                    <h2>Starter content</h2>
                    <p className="muted">
                      Optional examples, added beside your own words. Existing words and progress
                      are kept.
                    </p>
                    <Button
                      variant="secondary"
                      onClick={() =>
                        run(async () => {
                          await installStarter();
                          notify(
                            'Starter collection added. Existing starter words and all progress preserved.',
                          );
                        })
                      }
                    >
                      Add starter collection · 60 words
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() =>
                        run(async () => {
                          await installContextExamples();
                          notify('Contextual example sentences added.');
                        })
                      }
                    >
                      Add contextual example sentences · 3 sentences
                    </Button>
                  </section>
                </div>
              </details>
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
          )}
          {section === 'account' && <SyncSettings />}
        </div>
      </div>
      {restoreConfirmation}
      <ConfirmDialog
        open={reset}
        title="Reset all application data?"
        message="This deletes this browser’s library, progress and preferences. If sync is connected, the synchronized library is replaced too, so your other devices receive the empty library. This cannot be undone without a backup. Type RESET to confirm."
        confirmLabel="Reset all data"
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

/**
 * Learning preferences belong to each pack (v0.16.0, PD-07): Study preferences links to them
 * instead of repeating the form with a pack picker.
 */
function PackPreferencesLink() {
  const { packs } = useApp();
  return (
    <section className="panel stack">
      <h2>Pack learning preferences</h2>
      <p className="muted">
        Group size, learning objective and practice interaction are set for each pack in its Manage
        pack menu.
      </p>
      {packs.length ? (
        <ul className="settings-pack-links">
          {packs.map((pack) => (
            <li key={pack.id}>
              <Link to={`/packs/${pack.id}/overview?preferences=1`}>
                {pack.name} <ChevronRight size={15} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>Create a pack in Packs to set its learning preferences.</p>
      )}
    </section>
  );
}
