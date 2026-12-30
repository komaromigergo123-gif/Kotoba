import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight, PenLine } from 'lucide-react';
import { useApp, useAttemptHistory } from '../app/context';
import { ButtonLink, IconButton } from '../components/ui';
import { db, saveWord } from '../db/database';
import { wordsByPack } from '../domain/libraryIndex';
import type { Pack, Word } from '../domain/models';
import type { PackLearning } from '../guided/models';
import { recentPacks } from '../guided/activity';
import { PronunciationButton } from '../pronunciation/Pronunciation';
import { vocabularySpeech } from '../pronunciation/policy';
import { effectiveDifficulty } from '../analytics/metrics';
import { wordStatus } from '../progression/WordStatus';
import { PackMark } from './PackMark';
import { linesOf, recentWords } from './homeContent';
import { Cat, Train } from './illustrations';
import { usePreferences } from './store';
import type { Design } from './presets';

const WordEditorDialog = lazy(() =>
  import('../components/WordEditor').then((m) => ({ default: m.WordEditorDialog })),
);

/** What Continue learning says, in parts each design arranges its own way. */
export type HeroParts = {
  identity?: ReactNode;
  status?: ReactNode;
  action: ReactNode;
  /** The pack it continues, when there is one. */
  pack?: Pack;
};

const speak = (word: Word) => (
  <PronunciationButton
    text={vocabularySpeech(word)}
    source={{ text: word.japanese, reading: word.reading }}
  />
);

export function DesignHome({
  design,
  hero,
  today,
  journeys,
}: {
  design: Exclude<Design, 'classic'>;
  hero: HeroParts;
  today: ReactNode;
  journeys: readonly PackLearning[];
}) {
  const { words, examples } = useApp();
  const history = useAttemptHistory();
  const { cat } = usePreferences();
  const { pack } = hero;
  const journey = journeys.find((item) => item.packId === pack?.id);
  const recent = useMemo(
    () => recentWords(history, words, { pack, journey }),
    [history, words, pack, journey],
  );
  const lines = useMemo(() => linesOf(recent, examples), [recent, examples]);
  const members = pack ? (wordsByPack(words).get(pack.id) ?? []) : recent;
  const overview = pack && (
    <ButtonLink variant="ghost" className="home-overview-link" to={`/packs/${pack.id}/overview`}>
      Overview <ChevronRight size={15} aria-hidden="true" />
    </ButtonLink>
  );
  const parts = { hero, today, overview, cat: cat && <Cat /> };
  switch (design) {
    case 'refined':
      return <RefinedHome {...parts} members={members} recent={recent.slice(0, 4)} />;
    case 'cadence':
      return <CadenceHome {...parts} recent={recent} />;
    case 'paper':
      return <PaperHome {...parts} line={lines[0]} />;
    case 'playback':
      return <PlaybackHome {...parts} lines={lines} recent={recent} />;
  }
}
type Parts = { hero: HeroParts; today: ReactNode; overview: ReactNode; cat: ReactNode };

function RefinedHome({
  hero,
  today,
  overview,
  cat,
  members,
  recent,
}: Parts & { members: readonly Word[]; recent: Word[] }) {
  const history = useAttemptHistory();
  const [editing, setEditing] = useState<Word>();
  return (
    <>
      <div className="home-overview">
        <section className="learning-hero stack">
          <h2>Continue learning</h2>
          <div className="home-identity">
            {members.length > 0 && <PackMark members={members} />}
            {hero.identity}
          </div>
          {hero.status}
          <div className="home-actions">
            {hero.action}
            {overview}
          </div>
          {cat}
        </section>
        {today}
      </div>
      {recent.length > 0 && (
        <section className="home-recent" aria-labelledby="home-recent-title">
          <div className="home-section-heading">
            <h2 id="home-recent-title">Recent vocabulary</h2>
            <ButtonLink variant="ghost" to="/vocabulary">
              Vocabulary <ArrowRight size={16} aria-hidden="true" />
            </ButtonLink>
          </div>
          <ul>
            {recent.map((word) => {
              const metrics = history.metrics.get(word.id);
              const difficult = effectiveDifficulty(word, metrics);
              return (
                <li key={word.id}>
                  <span className="home-word">
                    {speak(word)}
                    <span lang="ja">
                      {word.japanese}
                      {word.reading !== word.japanese && <small>{word.reading}</small>}
                    </span>
                  </span>
                  <span className="home-gloss">{word.meanings.join(' / ')}</span>
                  <span className="home-word-status" data-difficult={difficult || undefined}>
                    {difficult ? 'Difficult' : wordStatus(metrics)}
                  </span>
                  <IconButton
                    tooltip="Edit word"
                    aria-label={`Edit ${word.japanese}`}
                    onClick={() => void db.words.get(word.id).then(setEditing)}
                  >
                    <PenLine size={16} />
                  </IconButton>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {editing && (
        <Suspense>
          <WordEditorDialog
            open
            word={editing}
            save={saveWord}
            onClose={() => setEditing(undefined)}
          />
        </Suspense>
      )}
    </>
  );
}

function CadenceHome({ hero, today, overview, cat, recent }: Parts & { recent: Word[] }) {
  const [at, setAt] = useState(0);
  const word = recent[Math.min(at, recent.length - 1)];
  const step = (by: number) => setAt((at + by + recent.length) % recent.length);
  // Enter continues from the page itself, as the prototype's desk does.
  useEffect(() => {
    const enter = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.repeat || event.target !== document.body) return;
      document.querySelector<HTMLElement>('.home-actions .btn-primary')?.click();
    };
    addEventListener('keydown', enter);
    return () => removeEventListener('keydown', enter);
  }, []);
  return (
    <section className="cadence-home">
      <h2 className="sr-only">Continue learning</h2>
      {hero.identity}
      {word && (
        <div className="cadence-word" role="group" aria-label="Recent words">
          <IconButton tooltip="Previous word" aria-label="Previous word" onClick={() => step(-1)}>
            <ChevronLeft size={18} />
          </IconButton>
          <div aria-live="polite">
            <div className="cadence-term" lang="ja">
              {word.reading === word.japanese ? (
                word.japanese
              ) : (
                <ruby>
                  {word.japanese}
                  <rt>{word.reading}</rt>
                </ruby>
              )}
              {speak(word)}
            </div>
            <p>{word.meanings.join(' / ')}</p>
          </div>
          <IconButton tooltip="Next word" aria-label="Next word" onClick={() => step(1)}>
            <ChevronRight size={18} />
          </IconButton>
        </div>
      )}
      {cat}
      <div className="home-actions">
        {hero.action}
        <ButtonLink variant="ghost" to="/practice">
          Choose exercises
        </ButtonLink>
      </div>
      <div className="home-status">
        <div>{hero.status}</div>
        {overview}
      </div>
      {today}
    </section>
  );
}

function PaperHome({
  hero,
  today,
  overview,
  cat,
  line,
}: Parts & { line?: ReturnType<typeof linesOf>[number] }) {
  const { packs, words, sessions } = useApp();
  const { attemptsBySession } = useAttemptHistory();
  const navigate = useNavigate();
  const shelf = useMemo(
    () => recentPacks(packs, sessions, attemptsBySession).slice(0, 4),
    [packs, sessions, attemptsBySession],
  );
  return (
    <div className="paper-home">
      <div className="paper-columns" data-alone={!shelf.length || undefined}>
        <section className="paper-current">
          <h2>Continue learning</h2>
          {hero.identity}
          {hero.status}
          {line && (
            <blockquote>
              <p lang="ja">
                {line.japanese}
                <PronunciationButton text={line.japanese} label="Pronounce sentence" />
              </p>
              <p>{line.translation}</p>
            </blockquote>
          )}
          <div className="home-actions">
            {hero.action}
            {overview}
          </div>
          {cat}
        </section>
        {shelf.length > 0 && (
          <section className="paper-shelf" aria-labelledby="paper-shelf-title">
            <h2 id="paper-shelf-title">Packs</h2>
            <ul>
              {shelf.map((pack) => {
                const members = (wordsByPack(words).get(pack.id) ?? []).filter((w) => !w.archived);
                return (
                  <li key={pack.id}>
                    <button type="button" onClick={() => void navigate(`/packs/${pack.id}`)}>
                      <PackMark members={members} />
                      <span>
                        <strong>{pack.name}</strong>
                        <small>
                          {members.length} {members.length === 1 ? 'word' : 'words'}
                        </small>
                      </span>
                      <ChevronRight size={17} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
      {today}
    </div>
  );
}

function PlaybackHome({
  hero,
  today,
  overview,
  cat,
  lines,
  recent,
}: Parts & { lines: ReturnType<typeof linesOf>; recent: Word[] }) {
  const [at, setAt] = useState(0);
  const line = lines[Math.min(at, lines.length - 1)];
  // Without sentences the same place shows the words themselves.
  const word = lines.length ? undefined : recent[Math.min(at, recent.length - 1)];
  const count = lines.length || recent.length;
  return (
    <>
      <div className="playback-home" data-alone={!count || undefined}>
        <section className="playback-current">
          <h2 className="sr-only">Continue learning</h2>
          <div className="playback-still">
            <Train />
            {(line || word) && (
              <p className="playback-subtitle" lang="ja">
                <span>{line ? line.japanese : word!.japanese}</span>
                {line ? (
                  <PronunciationButton text={line.japanese} label="Pronounce sentence" />
                ) : (
                  speak(word!)
                )}
              </p>
            )}
          </div>
          <p className="playback-translation">
            {line ? line.translation : word?.meanings.join(' / ')}
          </p>
          <div className="playback-title">
            <div>
              {hero.identity}
              {hero.status}
            </div>
            <div className="home-actions">
              {hero.action}
              {overview}
            </div>
          </div>
          {cat}
        </section>
        {count > 0 && (
          <aside className="playback-lines" aria-labelledby="playback-lines-title">
            <div className="home-section-heading">
              <h2 id="playback-lines-title">
                {lines.length ? 'Recent sentences' : 'Recent words'}
              </h2>
              <span className="muted">
                {Math.min(at, count - 1) + 1} / {count}
              </span>
            </div>
            <ul>
              {(lines.length ? lines.map(({ id, japanese }) => ({ id, japanese })) : recent).map(
                (item, i) => (
                  <li key={item.id}>
                    <button type="button" aria-pressed={i === at} onClick={() => setAt(i)}>
                      <ChevronRight size={14} aria-hidden="true" />
                      <span lang="ja">{item.japanese}</span>
                    </button>
                  </li>
                ),
              )}
            </ul>
          </aside>
        )}
      </div>
      {today}
    </>
  );
}
