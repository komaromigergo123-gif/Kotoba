import { folderHref, rememberPacks, useRememberedPacks } from '../pages/packFolders';
import { QuickCapture } from '../capture/QuickCapture';
import { SyncAttention } from '../sync/SyncSettings';
import { useAutomaticBackups } from '../backup/BackupSettings';
import { usePersistentStorageRequest } from '../backup/persistence';
import { speech } from '../pronunciation/speech';
import { useReadingPreparation } from '../furigana/prepare';
import { lazy, Suspense, useEffect, useRef } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { Home, Gamepad2, BookOpen, Layers3, ChartNoAxesCombined, Settings } from 'lucide-react';
import { useApp } from './context';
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
export default function App() {
  const { settings, ready, packs, words } = useApp();
  const location = useLocation();
  const packsHref = useRememberedPacks();
  const activityPackId = /^\/packs\/([^/]+)\/(?:learn|overview|session|exam)$/.exec(
    location.pathname,
  )?.[1];
  const activityPack = packs.find((pack) => pack.id === activityPackId);
  useEffect(() => {
    if (activityPack) rememberPacks(folderHref(activityPack.folderId));
  }, [activityPack]);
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
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme =
        settings.theme === 'system' ? (media.matches ? 'dark' : 'light') : settings.theme;
      document.documentElement.dataset.motion = settings.animations ? 'on' : 'off';
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [settings]);
  useEffect(() => {
    speech.cancel();
    window.scrollTo(0, 0);
  }, [location.pathname, location.search]);
  useEffect(() => {
    if (settings.pronunciation?.enabled === false) speech.cancel();
  }, [settings.pronunciation?.enabled]);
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
          {links.map(([to, label, Icon]) => (
            <NavLink
              key={to}
              to={
                to === '/packs'
                  ? packsHref
                  : to === '/settings' && updateAvailable
                    ? '/settings?section=app'
                    : to
              }
              className={
                to === '/packs' && location.pathname.startsWith('/packs') ? 'active' : undefined
              }
              end={to === '/'}
              aria-description={
                to === '/settings' && updateAvailable ? 'Application update available' : undefined
              }
            >
              <Icon size={19} />
              {label}
              {to === '/settings' && updateAvailable && (
                <span className="app-update-dot" aria-hidden="true" />
              )}
            </NavLink>
          ))}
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
