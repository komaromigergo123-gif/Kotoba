import { useMemo, useState } from 'react';
import { useApp } from '../app/context';
import { db } from '../db/database';
import type { Example, Word } from '../domain/models';
import { missingKana, suggestKana } from '../domain/kanaSuggestion';
import { outdatesCurrentExam } from '../practice/examContent';
import { refreshFutureQuestions } from '../practice/editing';
import { KanaSuggestion } from './KanaSuggestion';
import { Button, Dialog } from './ui';
import { useConfirm } from './ConfirmDialog';

const SKIPPED = 'kotoba.kanaReview.skipped';
const readSkipped = (): string[] => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SKIPPED) ?? '[]');
    return Array.isArray(value) ? value.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
};

interface Gap {
  example: Example;
  word: Word;
  surface: string;
}

/** Sentences whose inflected blank accepts no kana (v0.17.0, issue #22 31A). */
export function kanaGaps(words: Word[], examples: Example[]): Gap[] {
  const byId = new Map(words.map((word) => [word.id, word]));
  return examples.flatMap((example) => {
    const word = byId.get(example.targetVocabularyId ?? '');
    return word && !word.archived && missingKana(example, word)
      ? [{ example, word, surface: example.segments.find((s) => s.blank)!.text }]
      : [];
  });
}

/** Add one kana answer to a sentence's blank, only while the sentence is as it was reviewed. */
export function acceptKana(example: Example, kana: string) {
  const value: Example = {
    ...example,
    segments: example.segments.map((segment) =>
      segment.blank
        ? { ...segment, acceptedAnswers: [...new Set([...segment.acceptedAnswers, kana])] }
        : segment,
    ),
  };
  const save = () =>
    db.transaction('rw', db.library, async () => {
      if (JSON.stringify(await db.examples.get(example.id)) !== JSON.stringify(example))
        throw new Error('This sentence changed. Close the list and open it again.');
      await db.examples.put(value);
      await refreshFutureQuestions();
    });
  return { value, save };
}

/**
 * Review of existing sentences without a kana answer: each is accepted (with an editable
 * suggestion where one can be derived) or skipped, one at a time. Nothing changes by itself.
 */
export function KanaReview() {
  const { words, examples, run } = useApp();
  const [open, setOpen] = useState(false);
  const [skipped, setSkipped] = useState(readSkipped);
  const [confirm, confirmation] = useConfirm();
  const gaps = useMemo(() => kanaGaps(words, examples), [words, examples]);
  const shown = gaps.filter(({ example }) => !skipped.includes(example.id));
  if (!gaps.length && !open) return null;
  const keep = (next: string[]) => {
    setSkipped(next);
    try {
      localStorage.setItem(SKIPPED, JSON.stringify(next));
    } catch {
      // Without storage a skip lasts until the page is reloaded.
    }
  };
  const wrongChoice = ({ example }: Gap, kana: string) =>
    example.distractors?.includes(kana)
      ? 'This is one of the sentence’s wrong choices.'
      : undefined;
  return (
    <>
      {gaps.length > 0 && (
        <Button variant="ghost" onClick={() => setOpen(true)}>
          Review kana answers{shown.length ? ` (${shown.length})` : ''}
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Review kana answers"
        className="kana-review"
      >
        <p>
          These sentences accept only the kanji spelling of their blank. Add the kana spelling to
          accept it when typing, or skip the sentence.
        </p>
        {shown.length ? (
          <ul className="kana-review-list">
            {shown.slice(0, 20).map((gap) => (
              <li key={gap.example.id}>
                <p lang="ja" className="kana-review-sentence">
                  {gap.example.segments.map((part, i) =>
                    part.blank ? (
                      <mark key={i}>{part.text}</mark>
                    ) : (
                      <span key={i}>{part.text}</span>
                    ),
                  )}
                </p>
                <p className="muted">{gap.example.translation}</p>
                <KanaSuggestion
                  surface={gap.surface}
                  suggestion={suggestKana(gap.surface, gap.word)}
                  acceptLabel="Accept"
                  declineLabel="Skip"
                  onAccept={(kana) => {
                    const problem = wrongChoice(gap, kana);
                    if (problem) return problem;
                    void run(async () => {
                      const { value, save } = acceptKana(gap.example, kana);
                      if (await outdatesCurrentExam({ example: value }))
                        await confirm({
                          title: `Accept “${kana}”?`,
                          message:
                            'This changes the content of a final exam you took, so its current result becomes outdated until you retake the exam.',
                          confirmLabel: 'Accept',
                          action: save,
                        });
                      else await save();
                    });
                  }}
                  onDecline={() => keep([...skipped, gap.example.id])}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p role="status">Nothing left to review.</p>
        )}
        {shown.length > 20 && <p className="muted">{shown.length - 20} more follow.</p>}
        {gaps.length > shown.length && (
          <Button variant="ghost" onClick={() => keep([])}>
            Show skipped sentences ({gaps.length - shown.length})
          </Button>
        )}
        {confirmation}
      </Dialog>
    </>
  );
}
