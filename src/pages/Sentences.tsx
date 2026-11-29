import { PronunciationButton } from '../pronunciation/Pronunciation';
import { useState } from 'react';
import { useApp } from '../app/context';
import { Button, Dialog, Field, Empty } from '../components/ui';
import { exampleSchema, uid, defaultConfig, type Example } from '../domain/models';
import { db } from '../db/database';
import { registry, seeded } from '../practice/exercises';
import { installContextExamples } from '../domain/contextExamples';
const lines = (s: string) =>
  s
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
export function SentencesPage() {
  const { examples, words, run } = useApp();
  const [editing, setEditing] = useState<Example | 'new' | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const filtered = examples.filter((e) =>
    `${e.japanese} ${e.translation}`.toLowerCase().includes(search.toLowerCase()),
  );
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / 25) - 1));
  return (
    <>
      <div className="page-heading heading-actions">
        <div>
          <h1>Example sentences</h1>
        </div>
        <Button onClick={() => setEditing('new')} disabled={!words.some((w) => !w.archived)}>
          Add sentence
        </Button>
      </div>
      <div className="toolbar">
        <Field label="Search sentences">
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </Field>
        <Button variant="secondary" onClick={() => run(installContextExamples)}>
          Add optional contextual examples
        </Button>
      </div>
      <p className="muted">
        The optional set adds three clearly marked words and four authored sentences. Existing
        entries and history are preserved.
      </p>
      {!filtered.length ? (
        <Empty title="No sentences yet">
          <p>Add a sentence or import a workbook with a Sentences sheet.</p>
        </Empty>
      ) : (
        filtered.slice(currentPage * 25, (currentPage + 1) * 25).map((e) => (
          <section className="panel sentence-card" key={e.id}>
            <h2 lang="ja">
              {e.japanese}
              <PronunciationButton text={e.japanese} label="Pronounce sentence" />
            </h2>
            <p>{e.translation}</p>
            <p className="muted">
              Target: {e.targetSurface || 'No exercise target authored'} ·{' '}
              {e.contextMeanings?.join(' / ')}
            </p>
            <div className="inline">
              <Button variant="secondary" onClick={() => setEditing(e)}>
                Edit sentence
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  if (
                    confirm('Delete this sentence? Existing question snapshots will be preserved.')
                  )
                    void run(() => db.examples.delete(e.id));
                }}
              >
                Delete sentence
              </Button>
            </div>
          </section>
        ))
      )}
      {filtered.length > 25 && (
        <div className="inline">
          <Button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>
            Previous sentences
          </Button>
          <span>
            Page {currentPage + 1} / {Math.ceil(filtered.length / 25)}
          </span>
          <Button
            disabled={(currentPage + 1) * 25 >= filtered.length}
            onClick={() => setPage(currentPage + 1)}
          >
            Next sentences
          </Button>
        </div>
      )}
      <Dialog
        open={!!editing}
        onOpenChange={() => setEditing(null)}
        title={editing === 'new' ? 'Add sentence' : 'Edit sentence'}
      >
        {editing && (
          <SentenceForm
            key={editing === 'new' ? 'new' : editing.id}
            example={editing === 'new' ? undefined : editing}
            onClose={() => setEditing(null)}
          />
        )}
      </Dialog>
    </>
  );
}
export function SentenceForm({
  example: initialExample,
  onClose,
  afterSave,
}: {
  example?: Example;
  onClose: () => void;
  afterSave?: () => Promise<void>;
}) {
  const [example] = useState(initialExample);
  const { words, run } = useApp();
  const [targetId, setTargetId] = useState(
    example?.targetVocabularyId ?? example?.vocabularyIds[0] ?? '',
  );
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<Example>();
  const blankIndex = example?.segments.findIndex((s) => s.blank) ?? -1;
  function read(form: HTMLFormElement) {
    const f = new FormData(form);
    const get = (key: string) => String(f.get(key) ?? '');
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
      contextMeanings: lines(get('meanings')),
      segments: [
        { text: before, blank: false, acceptedAnswers: [] },
        { text: surface, blank: true, acceptedAnswers: lines(get('answers')) },
        { text: after, blank: false, acceptedAnswers: [] },
      ],
      distractors: lines(get('distractors')),
      explanation: get('explanation'),
      japaneseOnly: f.get('japaneseOnly') === 'on',
      tiles: example?.tiles,
    });
  }
  const target = words.find((w) => w.id === targetId);
  const preview =
    draft && target
      ? (['context-meaning', 'sentence-completion', 'sentence-choice'] as const)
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
      <Field label="Find target vocabulary">
        <input value={search} onChange={(e) => setSearch(e.target.value)} />
      </Field>
      <Field label="Target vocabulary">
        <select required value={targetId} onChange={(e) => setTargetId(e.target.value)}>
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
      <p className="full muted">
        Author the exact text before, inside and after the blank. The three fields form the complete
        Japanese sentence. Add enough context to make the answer reasonable.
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
            example?.targetSurface ?? (blankIndex >= 0 ? example!.segments[blankIndex].text : '')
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
      <Field label="English translation">
        <textarea name="translation" required defaultValue={example?.translation} />
      </Field>
      <Field label="Context meanings · one per line">
        <textarea name="meanings" required defaultValue={example?.contextMeanings?.join('\n')} />
      </Field>
      <Field label="Accepted blank answers · one per line">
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
      <label className="check-line full">
        <input
          type="checkbox"
          name="japaneseOnly"
          defaultChecked={example?.japaneseOnly ?? false}
        />
        Sufficiently disambiguated for Japanese-only completion
      </label>
      <p className="muted full">
        Completion normally shows your translation as context. Approve Japanese-only use only when
        the Japanese prompt identifies the intended expression without it.
      </p>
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
        <Button type="submit">Save sentence</Button>
      </div>
      {!!preview.length && (
        <div className="panel full">
          <h3>Generated question preview</h3>
          {preview.map((q) => (
            <div key={q.exercise}>
              <strong>{registry[q.exercise].name}</strong>
              <p lang="ja">{q.prompt}</p>
              {q.exercise !== 'context-meaning' && <p>{draft?.translation}</p>}
              {q.exercise === 'context-meaning' && <p>Target expression: {draft?.targetSurface}</p>}
              <p>Accepted: {q.expected.join(' / ')}</p>
              {!!q.choices.length && <p>Choices: {q.choices.map((c) => c.label).join(' / ')}</p>}
            </div>
          ))}
        </div>
      )}
    </form>
  );
}
