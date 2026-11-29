import { QuickCapture } from '../capture/QuickCapture';
import { SyncStatus } from '../sync/SyncSettings';
import { useAutomaticBackups } from '../backup/BackupSettings';
import { speech } from '../pronunciation/speech';
import { useEffect } from 'react';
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
import { HomePage } from '../pages/Home';
import { PracticePage } from '../pages/Practice';
import { VocabularyPage } from '../pages/Vocabulary';
import { PacksPage } from '../pages/Packs';
import { StatisticsPage, HistoryPage } from '../pages/Analytics';
import { SettingsPage } from '../pages/Settings';
import { SentencesPage } from '../pages/Sentences';
import { GuidedLearningPage } from '../guided/GuidedLearning';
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
  useAutomaticBackups();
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
      <aside className="sidebar">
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
        <div className="sidebar-bottom">v0.5.1</div>
      </aside>
      <main className="main">
        <div className="sync-indicator">
          <SyncStatus />
        </div>
        {ready && <QuickCapture />}
        {ready ? (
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
        ) : (
          <p>Opening your vocabulary…</p>
        )}
      </main>
    </div>
  );
}
