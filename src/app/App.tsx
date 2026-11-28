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
  Leaf,
  ShieldCheck,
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
    window.scrollTo(0, 0);
  }, [location.pathname]);
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <NavLink to="/" className="brand">
          <div className="brand-mark">言</div>
          <div>
            Kotoba<span>言葉 · vocabulary practice</span>
          </div>
        </NavLink>
        <div className="nav-label">YOUR SPACE</div>
        <nav aria-label="Main navigation">
          {links.map(([to, label, Icon]) => (
            <NavLink key={to} to={to} end={to === '/'}>
              <Icon size={19} />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <Leaf size={20} />
          <p>
            A little practice.
            <br />A world of possibilities.
          </p>
          <div>
            <ShieldCheck size={13} /> Local by design · v0.3.1
          </div>
        </div>
      </aside>
      <main className="main">
        <div className="topbar">
          <span>YOUR JAPANESE, AT YOUR PACE</span>
          <span className="local-indicator">Saved on this device</span>
        </div>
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
        <footer>Made for curiosity. No schedules, no pressure.</footer>
      </main>
    </div>
  );
}
