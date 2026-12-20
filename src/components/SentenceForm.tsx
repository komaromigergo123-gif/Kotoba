import { useId, useMemo, useState } from 'react';
import { useApp } from '../app/context';
import { Button, Field } from '../components/ui';
import type { Example } from '../domain/models';
import { meaningsOf, unresolvedSense } from '../domain/meanings';
import { db } from '../db/database';
import {
  draftFromExample,
  exampleFromDraft,
  occurrenceContext,
  occurrences,
  sentenceShape,
  suggestedSurface,
  type SentenceDraft,
} from './sentenceDraft';
import { sentencePreviews } from './previews';
import { QuestionPreview } from './QuestionPreview';

const kanji = /\p{Script=Han}/u;
const kana = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;

/**
 * Add or edit a sentence (v0.16.6): the whole Japanese sentence, its translation and, to practice
 * it, the exact text to hide. A live preview shows the sentence and both sentence exercises.
 */
export function SentenceForm({
  example: initialExample,
  wordId,
  onClose,
  afterSave,
}: {
  example?: Example;
  wordId?: string;
  onClose: () => void;
  afterSave?: () => Promise<void>;
}) {
  const [example] = useState(initialExample);
  const [newId] = useState(() => crypto.randomUUID());
  const { words, run } = useApp();
  const id = useId();
  const shape = sentenceShape(example);
  const locked = shape.kind === 'protected';
  const [draft, setDraft] = useState<SentenceDraft>(() => draftFromExample(example, wordId));
  const [surfaceTouched, setSurfaceTouched] = useState(!!example);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const target = words.find((w) => w.id === draft.targetId);
  const update = (patch: Partial<SentenceDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setError('');
  };
  // Preselect the word's written form when it appears in the sentence (v0.16.6).
  const surface =
    surfaceTouched || draft.surface || !draft.practice
      ? draft.surface
      : suggestedSurface(target, draft.japanese);
  const starts = occurrences(draft.japanese, surface);
  const effective: SentenceDraft = {
    ...draft,
    surface,
    occurrence: starts.length === 1 ? 0 : draft.occurrence,
  };
  const built = useMemo(() => {
    try {
      return exampleFromDraft(effective, example, { wordId, target, id: newId });
    } catch (err) {
      return err instanceof Error ? err : new Error('Invalid sentence');
    }
  }, [JSON.stringify(effective), example, wordId, target, newId]);
  const previews = useMemo(() => sentencePreviews(target, words, built), [target, words, built]);
  // A legacy link to a removed meaning stays unresolved until the author chooses again (A33).
  const unresolved =
    !!example?.meaningId &&
    draft.meaningId === example.meaningId &&
    draft.targetId === example.targetVocabularyId &&
    !!target &&
    unresolvedSense(target, example);
  const showSurface = draft.practice || !!draft.meaningId || !!example?.targetSurface;
  const leading =
    !example?.segments.some((s) => s.blank) ||
    example.segments.find((s) => s.blank)?.acceptedAnswers[0] ===
      example.segments.find((s) => s.blank)?.text;
  const missingKana =
    draft.practice &&
    !!surface &&
    kanji.test(surface) &&
    surface !== target?.japanese &&
    !draft.answers.split('\n').some((line) => kana.test(line.trim()));
  const formId = `${id}-sentence`;
  const chooseWord =
    !wordId || (!!example?.targetVocabularyId && example.targetVocabularyId !== wordId);
  return (
    <div className="editor-shell">
      <div className="editor-layout">
        <form
          id={formId}
          className="form-grid editor-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (built instanceof Error) {
              setError(built.message);
              return;
            }
            setError('');
            const value = built;
            void run(async () => {
              await db.transaction('rw', db.tables, async () => {
                if (
                  example &&
                  JSON.stringify(await db.examples.get(example.id)) !== JSON.stringify(example)
                )
                  throw new Error(
                    'This example changed elsewhere. Close and reopen the editor before saving.',
                  );
                if (!(await db.words.get(draft.targetId)))
                  throw new Error('Choose an existing word.');
                await db.examples.put(value);
                await afterSave?.();
              });
              onClose();
            });
          }}
        >
          {chooseWord && !locked && (
            <>
              <Field label="Find a word">
                <input value={search} onChange={(e) => setSearch(e.target.value)} />
              </Field>
              <Field label="Word practiced in this sentence">
                <select
                  required
                  value={draft.targetId}
                  onChange={(e) => update({ targetId: e.target.value, meaningId: '' })}
                >
                  <option value="">Choose a word</option>
                  {[
                    ...new Map(
                      [
                        ...(target ? [target] : []),
                        ...words
                          .filter(
                            (w) =>
                              !w.archived &&
                              `${w.japanese} ${w.reading} ${w.meanings.join(' ')}`
                                .toLowerCase()
                                .includes(search.toLowerCase()),
                          )
                          .slice(0, 50),
                      ].map((w) => [w.id, w]),
                    ).values(),
                  ].map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.japanese} · {w.reading} · {w.meanings[0]}
                    </option>
                  ))}
                </select>
              </Field>
            </>
          )}
          {locked ? (
            <div className="full stack sentence-locked">
              <p className="muted field-hint">{shape.reason}</p>
              <p className="field-label">Japanese sentence</p>
              <p lang="ja" className="sentence-segments">
                {example!.segments.length
                  ? example!.segments.map((part, i) =>
                      part.blank ? (
                        <mark key={i}>{part.text}</mark>
                      ) : (
                        <span key={i}>{part.text}</span>
                      ),
                    )
                  : example!.japanese}
              </p>
            </div>
          ) : (
            <Field label="Japanese sentence">
              <textarea
                name="japanese"
                required
                lang="ja"
                rows={2}
                value={draft.japanese}
                onChange={(e) => update({ japanese: e.target.value })}
              />
            </Field>
          )}
          <div className={locked ? 'full field-with-hint' : 'field-with-hint'}>
            <Field label="English translation">
              <textarea
                name="translation"
                required
                rows={2}
                value={draft.translation}
                onChange={(e) => update({ translation: e.target.value })}
              />
            </Field>
          </div>
          {unresolved && (
            <p className="error full">
              The meaning linked to this sentence no longer exists. Sentence exercises skip it until
              you choose a meaning or Any meaning.
            </p>
          )}
          {!locked && (target?.meaningDetails?.length || unresolved) ? (
            <div className="full field-with-hint">
              <Field label="Meaning used in this sentence">
                <select
                  value={draft.meaningId}
                  onChange={(event) => update({ meaningId: event.target.value })}
                >
                  {unresolved && (
                    <option value={draft.meaningId}>Removed meaning (choose again)</option>
                  )}
                  <option value="">Any meaning</option>
                  {meaningsOf(target!)
                    .filter((sense) => sense.id)
                    .map((sense) => (
                      <option key={sense.id} value={sense.id}>
                        {sense.meaning}
                      </option>
                    ))}
                </select>
              </Field>
              <p className="muted field-hint">
                Optional. Shows this sentence with questions about that meaning.
              </p>
            </div>
          ) : null}
          {!locked && (
            <fieldset className="full stack sentence-practice">
              <legend>Sentence exercises</legend>
              <label className="check-line">
                <input
                  type="checkbox"
                  checked={draft.practice}
                  onChange={(e) => update({ practice: e.target.checked })}
                />
                Practice this sentence
              </label>
              <p className="muted field-hint">
                {draft.practice
                  ? 'The text to hide becomes the blank in Sentence typing and, with wrong answer choices, Sentence choice.'
                  : 'Off: an example shown with the word in introductions, word details and feedback.'}
              </p>
              {showSurface && (
                <div className="form-grid">
                  <div className="full field-with-hint">
                    <Field
                      label={draft.practice ? 'Text to hide' : 'The word as it appears (optional)'}
                    >
                      <input
                        name="surface"
                        lang="ja"
                        value={surface}
                        onChange={(e) => {
                          setSurfaceTouched(true);
                          const value = e.target.value;
                          update({
                            surface: value,
                            occurrence: occurrences(draft.japanese, value).length === 1 ? 0 : -1,
                          });
                        }}
                      />
                    </Field>
                    <p className="muted field-hint">
                      Exactly as written in the sentence. A conjugated form, such as 救った for
                      救う, is fine.
                    </p>
                    {!!surface && !!draft.japanese && !starts.length && (
                      <p className="error field-hint">Not found in the Japanese sentence.</p>
                    )}
                  </div>
                  {starts.length > 1 && (
                    <fieldset className="full stack occurrence-choice">
                      <legend>
                        “{surface}” appears {starts.length} times. Which one?
                      </legend>
                      {starts.map((start, i) => {
                        const part = occurrenceContext(draft.japanese, start, surface.length);
                        return (
                          <label key={start} className="check-line" lang="ja">
                            <input
                              type="radio"
                              name={`${id}-occurrence`}
                              checked={draft.occurrence === i}
                              onChange={() => update({ occurrence: i })}
                            />
                            <span>
                              {part.before}
                              <mark>{part.hidden}</mark>
                              {part.after}
                            </span>
                          </label>
                        );
                      })}
                    </fieldset>
                  )}
                  {draft.practice && (
                    <>
                      <div className="field-with-hint">
                        <Field label="Other correct answers · one per line">
                          <textarea
                            name="answers"
                            lang="ja"
                            rows={2}
                            value={draft.answers}
                            onChange={(e) => update({ answers: e.target.value })}
                          />
                        </Field>
                        <p className="muted field-hint">
                          {leading
                            ? 'Also accepted when typing the missing text, such as its kana spelling. The hidden text is always correct.'
                            : 'Accepted when typing the missing text. The first is shown as the correct choice.'}
                        </p>
                        {missingKana && (
                          <p className="muted field-hint">
                            Add the kana spelling to accept it when typing.
                          </p>
                        )}
                      </div>
                      <div className="field-with-hint">
                        <Field label="Wrong answer choices · one per line">
                          <textarea
                            name="distractors"
                            lang="ja"
                            rows={2}
                            value={draft.distractors}
                            onChange={(e) => update({ distractors: e.target.value })}
                          />
                        </Field>
                        <p className="muted field-hint">
                          Shown beside the correct answer in Sentence choice (up to 3). Without any,
                          only Sentence typing uses this sentence.
                        </p>
                      </div>
                      <div className="full field-with-hint">
                        <Field label="Meaning in this sentence (optional) · one per line">
                          <textarea
                            name="meanings"
                            rows={2}
                            value={draft.contextMeanings}
                            onChange={(e) => update({ contextMeanings: e.target.value })}
                          />
                        </Field>
                        <p className="muted field-hint">
                          Shown as the meaning after answering, instead of all the word’s meanings.
                        </p>
                      </div>
                    </>
                  )}
                </div>
              )}
            </fieldset>
          )}
          <div className="full field-with-hint">
            <Field label="Note shown after answering (optional)">
              <textarea
                name="explanation"
                rows={2}
                value={draft.explanation}
                onChange={(e) => update({ explanation: e.target.value })}
              />
            </Field>
            <p className="muted field-hint">
              A short explanation, such as a grammar point. Shown with the sentence in feedback.
            </p>
          </div>
          {error && (
            <p className="error full" role="alert">
              {error}
            </p>
          )}
        </form>
        <QuestionPreview
          title="Sentence preview"
          entries={previews}
          word={target}
          example={built instanceof Error ? undefined : built}
        />
        <div className="dialog-actions editor-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel sentence edit
          </Button>
          <Button type="submit" form={formId}>
            Save sentence
          </Button>
        </div>
      </div>
    </div>
  );
}
