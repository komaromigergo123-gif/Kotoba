import { useState } from 'react';
import { useApp } from '../app/context';
import { Button, Field } from '../components/ui';
import { exampleSchema, uid, defaultConfig, type Example } from '../domain/models';
import { meaningsOf, unresolvedSense } from '../domain/meanings';
import { db } from '../db/database';
import { registry, seeded } from '../practice/exercises';
const lines = (s: string) =>
  s
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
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
  const { words, run } = useApp();
  const [targetId, setTargetId] = useState(
    example?.targetVocabularyId ?? wordId ?? example?.vocabularyIds[0] ?? '',
  );
  const [advanced, setAdvanced] = useState(
    !!example?.segments.some((part) => part.blank) ||
      (!!example?.targetVocabularyId && !example.meaningId && !!example.contextMeanings?.length),
  );
  const [meaningId, setMeaningId] = useState(example?.meaningId ?? '');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<Example>();
  const blankIndex = example?.segments.findIndex((s) => s.blank) ?? -1;
  function read(form: HTMLFormElement) {
    const f = new FormData(form);
    const get = (key: string) => String(f.get(key) ?? '');
    if (!get('translation').trim() || (!advanced && !get('japanese').trim()))
      throw new Error('Japanese text and English translation are required.');
    const assigned =
      target && (unresolved || meaningsOf(target).some((sense) => sense.id === meaningId))
        ? meaningId
        : undefined;
    if (!advanced)
      return exampleSchema.parse({
        ...example,
        id: example?.id ?? uid(),
        japanese: get('japanese').trim(),
        translation: get('translation').trim(),
        vocabularyIds: [...new Set([...(example?.vocabularyIds ?? []), wordId ?? targetId])],
        segments: [],
        targetVocabularyId: assigned ? targetId : undefined,
        targetSurface: assigned ? get('targetSurface').trim() || undefined : undefined,
        meaningId: assigned,
        contextMeanings: assigned && assigned === example?.meaningId ? example.contextMeanings : [],
        distractors: undefined,
        japaneseOnly: false,
      });
    const before = get('before'),
      surface = get('surface'),
      after = get('after');
    return exampleSchema.parse({
      id: example?.id ?? uid(),
      japanese: before + surface + after,
      translation: get('translation'),
      vocabularyIds: [...new Set([...(example?.vocabularyIds ?? []), targetId])],
      targetVocabularyId: targetId,
      targetSurface: surface,
      meaningId: assigned,
      contextMeanings: lines(get('meanings')),
      segments: [
        { text: before, blank: false, acceptedAnswers: [] },
        { text: surface, blank: true, acceptedAnswers: lines(get('answers')) },
        { text: after, blank: false, acceptedAnswers: [] },
      ],
      distractors: lines(get('distractors')),
      explanation: get('explanation'),
      // Retired Japanese-only approval (A19) is kept as authored data, no longer edited.
      japaneseOnly: example?.japaneseOnly,
      tiles: example?.tiles,
    });
  }
  const target = words.find((w) => w.id === targetId);
  // A legacy link to a removed meaning stays unresolved until the author chooses again (A33).
  const unresolved =
    !!example?.meaningId &&
    meaningId === example.meaningId &&
    targetId === example.targetVocabularyId &&
    !!target &&
    unresolvedSense(target, example);
  const preview =
    draft && target
      ? (['sentence-completion', 'sentence-choice'] as const)
          .filter((id) => registry[id].eligible(target, words, [draft]))
          .map((id) => registry[id].generate(target, words, seeded(1), defaultConfig, 1, [draft]))
      : [];
  return (
    <form
      className="form-grid"
      onSubmit={(e) => {
        e.preventDefault();
        try {
          const value = read(e.currentTarget);
          void run(async () => {
            await db.transaction('rw', db.tables, async () => {
              if (
                example &&
                JSON.stringify(await db.examples.get(example.id)) !== JSON.stringify(example)
              )
                throw new Error(
                  'This example changed elsewhere. Close and reopen the editor before saving.',
                );
              if (!(await db.words.get(targetId)))
                throw new Error('Choose an existing target word.');
              await db.examples.put(value);
              await afterSave?.();
            });
            onClose();
          });
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Invalid sentence');
        }
      }}
    >
      {!wordId && (
        <>
          <Field label="Find target vocabulary">
            <input value={search} onChange={(e) => setSearch(e.target.value)} />
          </Field>
          <Field label="Target vocabulary">
            <select
              required
              value={targetId}
              onChange={(e) => {
                setTargetId(e.target.value);
                setMeaningId('');
              }}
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
      {!advanced && (
        <Field label="Japanese sentence">
          <textarea name="japanese" required lang="ja" defaultValue={example?.japanese} />
        </Field>
      )}
      <Field label="English translation">
        <textarea name="translation" required defaultValue={example?.translation} />
      </Field>
      {unresolved && (
        <p className="error">
          The meaning linked to this sentence no longer exists. Contextual exercises skip it until
          you choose a meaning or General example.
        </p>
      )}
      {target?.meaningDetails?.length || unresolved ? (
        <Field label="Meaning shown by this sentence">
          <select value={meaningId} onChange={(event) => setMeaningId(event.target.value)}>
            {unresolved && <option value={meaningId}>Removed meaning (choose again)</option>}
            <option value="">General example</option>
            {meaningsOf(target)
              .filter((sense) => sense.id)
              .map((sense) => (
                <option key={sense.id} value={sense.id}>
                  {sense.meaning}
                </option>
              ))}
          </select>
        </Field>
      ) : null}
      {!advanced && meaningId && (
        <Field label="Target expression in the sentence (optional)">
          <input name="targetSurface" lang="ja" defaultValue={example?.targetSurface} />
        </Field>
      )}
      <fieldset className="full">
        <legend>Contextual exercises</legend>
        <p className="muted field-hint">
          Without this, the sentence is a basic example shown with the word. With authored blank
          answers it becomes exercise-ready for Sentence completion; adding incorrect choices also
          enables Sentence completion (multiple choice).
        </p>
        <label className="check-line">
          <input
            type="checkbox"
            checked={advanced}
            onChange={(e) => setAdvanced(e.target.checked)}
          />
          Configure authored exercise answers
        </label>
        {advanced && (
          <div className="form-grid">
            <p className="full muted">
              Author the exact text before, inside and after the blank. The three fields form the
              complete Japanese sentence. Add enough context to make the answer reasonable.
            </p>
            <Field label="Text before target">
              <textarea
                name="before"
                lang="ja"
                defaultValue={
                  blankIndex >= 0
                    ? example!.segments
                        .slice(0, blankIndex)
                        .map((s) => s.text)
                        .join('')
                    : example?.japanese
                }
              />
            </Field>
            <Field label="Target surface / blank text">
              <input
                name="surface"
                lang="ja"
                required
                defaultValue={
                  example?.targetSurface ??
                  (blankIndex >= 0 ? example!.segments[blankIndex].text : '')
                }
              />
            </Field>
            <Field label="Text after target">
              <textarea
                name="after"
                lang="ja"
                defaultValue={
                  blankIndex >= 0
                    ? example!.segments
                        .slice(blankIndex + 1)
                        .map((s) => s.text)
                        .join('')
                    : ''
                }
              />
            </Field>
            <Field label="Context meanings (optional) · one per line">
              <textarea name="meanings" defaultValue={example?.contextMeanings?.join('\n')} />
            </Field>
            <Field label="Accepted blank answers · include contextual kana, one per line">
              <textarea
                name="answers"
                required
                defaultValue={
                  blankIndex >= 0 ? example!.segments[blankIndex].acceptedAnswers.join('\n') : ''
                }
              />
            </Field>
            <Field label="Optional incorrect choices · one per line">
              <textarea name="distractors" defaultValue={example?.distractors?.join('\n')} />
            </Field>
            <Field label="Optional explanation">
              <textarea name="explanation" defaultValue={example?.explanation} />
            </Field>
          </div>
        )}
      </fieldset>
      {error && (
        <p className="error full" role="alert">
          {error}
        </p>
      )}
      <div className="inline full">
        <Button
          type="button"
          variant="secondary"
          onClick={(e) => {
            try {
              setDraft(read(e.currentTarget.form!));
              setError('');
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Invalid sentence');
            }
          }}
        >
          Preview questions
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel sentence edit
        </Button>
        <Button type="submit">Save sentence</Button>
      </div>
      {!!preview.length && (
        <div className="panel full">
          <h3>Generated question preview</h3>
          {preview.map((q) => (
            <div key={q.exercise}>
              <strong>{registry[q.exercise].name}</strong>
              <p lang="ja">{q.prompt}</p>
              <p>{draft?.translation}</p>
              <p>Accepted: {q.expected.join(' / ')}</p>
              {!!q.choices.length && <p>Choices: {q.choices.map((c) => c.label).join(' / ')}</p>}
            </div>
          ))}
        </div>
      )}
    </form>
  );
}
