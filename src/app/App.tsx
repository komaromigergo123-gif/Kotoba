import { QuickCapture } from '../capture/QuickCapture';
import { SyncAttention } from '../sync/SyncSettings';
import { useAutomaticBackups } from '../backup/BackupSettings';
import { usePersistentStorageRequest } from '../backup/persistence';
import { speech } from '../pronunciation/speech';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';

import { useReadingPreparation } from '../furigana/prepare';
import { useNavigationType, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import {
  BookOpen,
  ChartNoAxesCombined,
  Ellipsis,
  Gamepad2,
  Home,
  Layers3,
  Settings,
} from 'lucide-react';
import { Dialog } from '../components/ui';
import { useApp } from './context';
import { setClassicTheme } from '../appearance/store';
import { PHONE, useMedia } from './useMedia';
import { db } from '../db/database';
import { packFinishedSessions } from '../db/snapshots';
import { discardAbandoned } from '../backup/restore';
import { warmUndoGuard } from '../practice/undo';
import { startSync } from '../sync/service';
import { markLocalReady } from './startup';
import { HomePage } from '../pages/Home';
// Capture beforeinstallprompt even when Settings has not been opened yet.
import '../pwa/AppSettings';
import { useAppUpdateStatus } from '../pwa/updates';
import { DailyStudyIndicator } from '../study/DailyStudyIndicator';
const VocabularyPage = lazy(() =>
  import('../pages/Vocabulary').then((m) => ({ default: m.VocabularyPage })),
);
const SettingsPage = lazy(() =>
  import('../pages/Settings').then((m) => ({ default: m.SettingsPage })),
);
const StatisticsPage = lazy(() =>
  import('../pages/Analytics').then((m) => ({ default: m.StatisticsPage })),
);
const PracticePage = lazy(() =>
  import('../pages/Practice').then((m) => ({ default: m.PracticePage })),
);
const ExamEntrancePage = lazy(() =>
  import('../practice/ExamEntrance').then((m) => ({ default: m.ExamEntrancePage })),
);
const PacksPage = lazy(() => import('../pages/Packs').then((m) => ({ default: m.PacksPage })));
const GuidedLearningPage = lazy(() =>
  import('../guided/GuidedLearning').then((m) => ({ default: m.GuidedLearningPage })),
);
const LearningOverviewPage = lazy(() =>
  import('../guided/LearningOverview').then((m) => ({ default: m.LearningOverviewPage })),
);
const links = [
  ['/', 'Home', Home],
  ['/practice', 'Practice', Gamepad2],
  ['/vocabulary', 'Vocabulary', BookOpen],
  ['/packs', 'Packs', Layers3],
  ['/statistics', 'Statistics', ChartNoAxesCombined],
  ['/settings', 'Settings', Settings],
] as const;
/** Destinations phones keep behind More, so the bottom navigation is one row (decision 71). */
const moreLinks: readonly string[] = ['/statistics', '/settings'];
const WARM_AFTER_MS = 400;
const PACK_AFTER_MS = 30_000;
/** A pause that ends when the browser has nothing better to do. */
const idle = () =>
  new Promise<void>((resolve) =>
    setTimeout(
      () =>
        typeof requestIdleCallback === 'function'
          ? requestIdleCallback(() => resolve())
          : resolve(),
      60,
    ),
  );
export default function App() {
  const { settings, ready, words } = useApp();
  const location = useLocation();
  const navigation = useNavigationType();
  const positions = useRef(new Map<string, number>());
  const phone = useMedia(PHONE);
  const [more, setMore] = useState(false);
  const updateStatus = useAppUpdateStatus();
  const updateAvailable = updateStatus === 'available' || updateStatus === 'reload';
  const sidebar = useRef<HTMLElement>(null);
  useAutomaticBackups();
  useReadingPreparation();
  usePersistentStorageRequest(ready, words.length > 0);
  useEffect(() => {
    const element = sidebar.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (matchMedia('(max-width: 600px)').matches)
        document.documentElement.style.setProperty(
          '--mobile-nav-height',
          `${element.getBoundingClientRect().height}px`,
        );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!ready) return;
    markLocalReady();
    window.kotobaStartup?.ready();
    // Give local content a paint before snapshot work competes for the main thread.
    let timer: ReturnType<typeof setTimeout>;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(startSync, 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [ready]);
  // The comparison Undo needs is prepared while the learner looks around (v0.18.0), so the first
  // answer of a session never waits for it.
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => void warmUndoGuard(), WARM_AFTER_MS);
    return () => clearTimeout(timer);
  }, [ready]);
  // Sessions stored whole by earlier versions are packed once, long after the page is usable.
  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    const timer = setTimeout(
      () =>
        void packFinishedSessions(db, idle, () => stopped)
          // What a restore left behind when its tab was closed.
          .then(discardAbandoned)
          .catch(() => undefined),
      PACK_AFTER_MS,
    );
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [ready]);
  useEffect(() => {
    if (!ready) return;
    setClassicTheme(settings.theme);
    document.documentElement.dataset.motion = settings.animations ? 'on' : 'off';
  }, [ready, settings.theme, settings.animations]);
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) speech.cancel();
    };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', speech.cancel);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', speech.cancel);
      speech.cancel();
    };
  }, []);
  useEffect(() => {
    setMore(false);
    speech.cancel();
    const saved = positions.current;
    const top = navigation === 'POP' ? (saved.get(location.key) ?? 0) : 0;
    let last = top;
    const remember = () => {
      last = window.scrollY;
    };
    window.addEventListener('scroll', remember, { passive: true });
    // Lazy routes may mount before their content has height. Stop after the first fit.
    const resize = new ResizeObserver(() => {
      if (document.documentElement.scrollHeight >= top + innerHeight) {
        window.scrollTo(0, top);
        resize.disconnect();
      }
    });
    if (top) resize.observe(document.body);
    else window.scrollTo(0, 0);
    const timeout = setTimeout(() => resize.disconnect(), 2500);
    return () => {
      clearTimeout(timeout);
      resize.disconnect();
      window.removeEventListener('scroll', remember);
      saved.set(location.key, last);
      if (saved.size > 64) saved.delete(saved.keys().next().value!);
    };
  }, [location.key]);
  useEffect(() => {
    if (settings.pronunciation?.enabled === false) speech.cancel();
  }, [settings.pronunciation?.enabled]);
  const navLink = (to: string, label: string, Icon: typeof Home) => {
    const update = to === '/settings' && updateAvailable;
    return (
      <NavLink
        key={to}
        to={update ? '/settings?section=app' : to}
        end={to === '/'}
        // A link to the current page changes no route, so it closes More itself.
        onClick={() => setMore(false)}
        aria-description={update ? 'Application update available' : undefined}
      >
        <Icon size={19} />
        {label}
        {update && <span className="app-update-dot" aria-hidden="true" />}
      </NavLink>
    );
  };
  return (
    <div className="app-shell">
      <aside className="sidebar" ref={sidebar}>
        <NavLink to="/" className="brand">
          <div className="brand-mark">言</div>
          <div>
            Kotoba<span>言葉 · vocabulary practice</span>
          </div>
        </NavLink>

        <nav aria-label="Main navigation">
          {links
            .filter(([to]) => !phone || !moreLinks.includes(to))
            .map(([to, label, Icon]) => navLink(to, label, Icon))}
          {phone && (
            <Dialog
              open={more}
              onOpenChange={setMore}
              title="More"
              className="more-menu"
              trigger={
                <button
                  type="button"
                  className={
                    moreLinks.some((to) => location.pathname.startsWith(to)) ? 'active' : undefined
                  }
                  aria-description={updateAvailable ? 'Application update available' : undefined}
                >
                  <Ellipsis size={19} aria-hidden="true" />
                  More
                  {updateAvailable && <span className="app-update-dot" aria-hidden="true" />}
                </button>
              }
            >
              <nav className="more-links" aria-label="More destinations">
                {links
                  .filter(([to]) => moreLinks.includes(to))
                  .map(([to, label, Icon]) => navLink(to, label, Icon))}
              </nav>
            </Dialog>
          )}
        </nav>
      </aside>
      <main className="main" data-page={location.pathname.split('/')[1] || 'home'}>
        {ready && <DailyStudyIndicator />}
        <SyncAttention />
        {ready && <QuickCapture />}
        {ready ? (
          <Suspense fallback={<p>Opening page…</p>}>
            <div className="page-workspace">
              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/practice" element={<PracticePage />} />
                <Route path="/vocabulary" element={<VocabularyPage />} />
                <Route path="/sentences" element={<Navigate to="/vocabulary" replace />} />
                <Route path="/packs" element={<PacksPage />} />
                <Route path="/packs/folders/:folderId?" element={<PacksPage insideFolder />} />
                <Route path="/packs/:packId" element={<PacksPage />} />
                <Route path="/packs/:packId/session" element={<PracticePage />} />
                <Route path="/packs/:packId/exam" element={<ExamEntrancePage />} />
                <Route path="/packs/:packId/learn" element={<GuidedLearningPage />} />
                <Route path="/packs/:packId/overview" element={<LearningOverviewPage />} />
                <Route path="/statistics" element={<StatisticsPage />} />
                <Route path="/history" element={<Navigate to="/statistics" replace />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<HomePage />} />
              </Routes>
            </div>
          </Suspense>
        ) : (
          <p>Opening your vocabulary…</p>
        )}
      </main>
    </div>
  );
}
