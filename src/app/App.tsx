import { QuickCapture } from '../capture/QuickCapture';
import { SyncStatus } from '../sync/SyncSettings';
import { useAutomaticBackups } from '../backup/BackupSettings';
import { speech } from '../pronunciation/speech';
import { lazy, Suspense, useEffect, useRef } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import {
  Home,
  Gamepad2,
  BookOpen,
  Layers3,
  ChartNoAxesCombined,
  History,
  Settings,
} from 'lucide-react';
import { useApp } from './context';
import { startSync } from '../sync/service';
import { markLocalReady } from './startup';
import { HomePage } from '../pages/Home';
import { PracticePage } from '../pages/Practice';
import { PacksPage } from '../pages/Packs';
import { SentencesPage } from '../pages/Sentences';
import { GuidedLearningPage } from '../guided/GuidedLearning';
// Capture beforeinstallprompt even when Settings has not been opened yet.
import '../pwa/InstallSettings';
const VocabularyPage = lazy(() =>
  import('../pages/Vocabulary').then((m) => ({ default: m.VocabularyPage })),
);
const SettingsPage = lazy(() =>
  import('../pages/Settings').then((m) => ({ default: m.SettingsPage })),
);
const StatisticsPage = lazy(() =>
  import('../pages/Analytics').then((m) => ({ default: m.StatisticsPage })),
);
const HistoryPage = lazy(() =>
  import('../pages/Analytics').then((m) => ({ default: m.HistoryPage })),
);
const links = [
  ['/', 'Home', Home],
  ['/practice', 'Practice', Gamepad2],
  ['/vocabulary', 'Vocabulary', BookOpen],
  ['/sentences', 'Sentences', BookOpen],
  ['/packs', 'Packs', Layers3],
  ['/statistics', 'Statistics', ChartNoAxesCombined],
  ['/history', 'History', History],
  ['/settings', 'Settings', Settings],
] as const;
export default function App() {
  const { settings, ready } = useApp();
  const location = useLocation();
  const sidebar = useRef<HTMLElement>(null);
  useAutomaticBackups();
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
            <NavLink key={to} to={to} end={to === '/'}>
              <Icon size={19} />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">v0.5.3</div>
      </aside>
      <main className="main">
        <div className="sync-indicator">
          <SyncStatus />
        </div>
        {ready && <QuickCapture />}
        {ready ? (
          <Suspense fallback={<p>Opening page…</p>}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/practice" element={<PracticePage />} />
              <Route path="/vocabulary" element={<VocabularyPage />} />
              <Route path="/sentences" element={<SentencesPage />} />
              <Route path="/packs" element={<PacksPage />} />
              <Route path="/packs/:packId/learn" element={<GuidedLearningPage />} />
              <Route path="/statistics" element={<StatisticsPage />} />
              <Route path="/history" element={<HistoryPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<HomePage />} />
            </Routes>
          </Suspense>
        ) : (
          <p>Opening your vocabulary…</p>
        )}
      </main>
    </div>
  );
}
