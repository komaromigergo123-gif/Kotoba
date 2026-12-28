import { FamiliaritySettings } from '../progression/FamiliaritySettings';
import { ShortcutSettings } from '../practice/ShortcutSettings';
import { SyncSettings } from '../sync/SyncSettings';
import { AppSettings } from '../pwa/AppSettings';
import { BackupSettings } from '../backup/BackupSettings';
import { useShortcutLabel } from '../practice/shortcuts';
import { PronunciationSettings } from '../pronunciation/PronunciationSettings';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  DatabaseBackup,
  Download,
  Info,
  Keyboard,
  Palette,
  UserRound,
  Volume2,
} from 'lucide-react';
import { useApp } from '../app/context';
import { PHONE_DEVICE, useMedia } from '../app/useMedia';
import { Button, Field } from '../components/ui';
import { db } from '../db/database';
import { SavedBackups, downloadCurrentBackup } from '../backup/SavedBackups';
import { ResetSettings } from '../backup/ResetSettings';
import { RestoreBackup } from '../backup/RestoreBackup';
import { usePersistedStorage } from '../backup/persistence';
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
const allSections = [
  ['appearance', 'Appearance', Palette],
  ['learning', 'Study preferences', BookOpen],
  ['audio', 'Audio', Volume2],
  ['keyboard', 'Keyboard', Keyboard],
  ['data', 'Data & backups', DatabaseBackup],
  ['account', 'Account', UserRound],
  ['app', 'About Kotoba', Info],
] as const;
/** Below the desktop sidebar's width, Settings is a category list with one page each (v0.16.6). */
export const SETTINGS_LIST = '(max-width: 999px)';
/** The category last opened from the list, so returning to the list focuses it again. */
let lastOpened: string | undefined;
export function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const furiganaMode = useFuriganaMode();
  // Keyboard shortcuts are mentioned only where a keyboard is likely (PA-11).
  const coarsePointer = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  // Phones have no Keyboard settings, in either orientation (decision 74).
  const phone = useMedia(PHONE_DEVICE);
  const sections = allSections.filter(([id]) => !phone || id !== 'keyboard');
  const requested = sections.find(([id]) => id === params.get('section'));
  const section = requested?.[0] ?? 'appearance';
  const listLayout = useMedia(SETTINGS_LIST);
  const location = useLocation();
  const navigate = useNavigate();
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const pageTitle = sections.find(([id]) => id === section)![1];
  const fromList = !!(location.state as { fromList?: boolean } | null)?.fromList;
  const key = useShortcutLabel();
  const { settings, run } = useApp();
  const persisted = usePersistedStorage();
  const [managing, setManaging] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  // On a category page the page title already names the category: a first panel heading that
  // repeats it is left out (v0.16.6), so the page never shows the same title twice.
  useEffect(() => {
    const heading = content.current?.querySelector(
      ':scope > .panel:first-child > h2, :scope > * > .panel:first-child > h2',
    );
    if (!(heading instanceof HTMLElement)) return;
    heading.hidden = listLayout && heading.textContent?.trim() === pageTitle;
  });
  // A category opened from the list starts at its title (focus and scroll).
  useEffect(() => {
    if (!listLayout || !requested) return;
    window.scrollTo(0, 0);
    if (fromList) pageHeading.current?.focus();
  }, [listLayout, requested?.[0]]);
  if (phone && params.get('section') === 'keyboard') return <Navigate to="/settings" replace />;
  if (listLayout && !requested)
    return (
      <>
        <div className="page-heading">
          <h1>Settings</h1>
        </div>
        <nav className="settings-list" aria-label="Settings sections">
          <ul>
            {sections.map(([id, label, Icon]) => (
              <li key={id}>
                <Link
                  to={`/settings?section=${id}`}
                  state={{ fromList: true }}
                  onClick={() => (lastOpened = id)}
                  ref={(link) => {
                    if (link && lastOpened === id && document.activeElement === document.body) {
                      link.focus();
                      lastOpened = undefined;
                    }
                  }}
                >
                  <Icon size={20} aria-hidden="true" />
                  <span>{label}</span>
                  <ChevronRight size={20} aria-hidden="true" className="settings-list-chevron" />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </>
    );
  return (
    <>
      {listLayout ? (
        <div className="page-heading settings-page-heading">
          <Button
            variant="ghost"
            className="settings-back"
            onClick={() => (fromList ? navigate(-1) : navigate('/settings', { replace: true }))}
          >
            <ChevronLeft size={20} aria-hidden="true" />
            Settings
          </Button>
          <h1 ref={pageHeading} tabIndex={-1}>
            {pageTitle}
          </h1>
        </div>
      ) : (
        <div className="page-heading">
          <h1>Settings</h1>
        </div>
      )}
      <div className="settings-layout">
        {!listLayout && (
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
        )}
        <div className="settings-content" key={section} ref={content}>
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
                    {!coarsePointer &&
                      !phone &&
                      key('reading') &&
                      ` ${key('reading')} shows a reading.`}
                  </p>
                  <Field label="Sentence readings (furigana) · this device">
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
                <FamiliaritySettings />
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
            </>
          )}
          {section === 'audio' && <PronunciationSettings />}
          {section === 'keyboard' && <ShortcutSettings />}
          {section === 'data' && (
            <div className="settings-single">
              {/* One Backups panel (v0.16.6): download, restore, automatic backups and the
                  single entry to every saved backup. */}
              <section className="panel stack">
                <h2>Backups</h2>
                <p>A backup file holds your words, progress and preferences.</p>
                <div className="settings-actions">
                  <Button onClick={() => void run(downloadCurrentBackup)}>
                    <Download size={16} />
                    Download backup
                  </Button>
                  <RestoreBackup />
                </div>
                {persisted === false && !settings.automaticBackups?.enabled && (
                  <p className="notice" data-tone="warning">
                    This browser may remove Kotoba’s data when the device runs low on space. Keep a
                    backup: download one now or set up automatic backups.
                  </p>
                )}
                <BackupSettings />
                <button type="button" className="settings-row" onClick={() => setManaging(true)}>
                  <span>
                    <strong>Manage saved backups</strong>
                    <small>Download or remove backups kept on this device</small>
                  </span>
                  <ChevronRight size={20} aria-hidden="true" />
                </button>
              </section>
              <SavedBackups open={managing} onClose={() => setManaging(false)} />
              <ResetSettings />
            </div>
          )}
          {section === 'account' && (
            <div className="settings-single">
              <SyncSettings />
            </div>
          )}
        </div>
      </div>
    </>
  );
}
