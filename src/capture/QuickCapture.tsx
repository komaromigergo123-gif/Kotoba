import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useApp } from '../app/context';
import { WordEditorDialog } from '../components/WordEditor';
import type { Word } from '../domain/models';
import { savePracticeWord } from '../practice/editing';
import { protectedAnswers } from '../practice/readings';
import { speech } from '../pronunciation/speech';

/**
 * Add word (v0.16.7): from Vocabulary, a pack's Manage pack menu and Home's first use. `packId`
 * is the contextual default pack; without one the last pack a word was added to (v0.17.0: also from
 * Vocabulary without a pack filter); '' is none.
 */
export const openQuickCapture = (packId?: string) =>
  window.dispatchEvent(new CustomEvent('kotoba-quick-add', { detail: packId }));

export function QuickCapture() {
  const { sessions } = useApp();
  const location = useLocation();
  const protectedPractice = sessions.some(
    (s) =>
      s.status === 'active' &&
      protectedAnswers(s.config) &&
      (s.guided
        ? location.pathname === `/packs/${s.guided.packId}/learn`
        : location.pathname === '/practice' ||
          location.pathname === `/packs/${s.officialExam?.packId}/session`),
  );
  const [open, setOpen] = useState(false);
  const [packId, setPackId] = useState<string>();
  const [existing, setExisting] = useState<Word>();
  const [round, setRound] = useState(0);
  useEffect(() => {
    const handler = (event: Event) => {
      if (protectedPractice) return;
      speech.cancel();
      // An event without a pack carries null: the last pack used applies, not “no pack”.
      setPackId((event as CustomEvent<string | null>).detail ?? undefined);
      setExisting(undefined);
      setRound((n) => n + 1);
      setOpen(true);
    };
    window.addEventListener('kotoba-quick-add', handler);
    return () => window.removeEventListener('kotoba-quick-add', handler);
  });
  if (protectedPractice) return null;
  const close = () => {
    setOpen(false);
    setExisting(undefined);
  };
  return existing ? (
    <WordEditorDialog
      key={existing.id}
      open={open}
      word={existing}
      save={savePracticeWord}
      onClose={close}
    />
  ) : (
    <WordEditorDialog
      key={round}
      open={open}
      packId={packId}
      onClose={close}
      onEditExisting={setExisting}
      onAnother={(packIds) => {
        setPackId(packIds[0] ?? '');
        setRound((n) => n + 1);
      }}
    />
  );
}
