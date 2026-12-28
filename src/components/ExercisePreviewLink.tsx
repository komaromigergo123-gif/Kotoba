import { Eye } from 'lucide-react';
import { useState } from 'react';
import { starterWords } from '../domain/starter';
import type { Example, ExerciseId } from '../domain/models';
import { registry } from '../practice/exercises';
import { useBackLayer } from './backLayers';
import { wordPreviews } from './previews';
import { QuestionPreview } from './QuestionPreview';
import { Dialog } from './ui';

// Create only on opening, independently of whether a learner has installed the starter pack.
function sample() {
  const words = starterWords();
  const word = words.find((w) => w.japanese === '水')!;
  const sentence: Example = {
    id: 'preview-water',
    japanese: '水を飲みます。',
    translation: 'I drink water.',
    vocabularyIds: [word.id],
    targetVocabularyId: word.id,
    targetSurface: word.japanese,
    segments: [
      { text: word.japanese, blank: true, acceptedAnswers: [word.japanese, word.reading] },
      { text: 'を飲みます。', blank: false, acceptedAnswers: [] },
    ],
  };
  return wordPreviews(word, words, [sentence]);
}

export function ExercisePreviewLink({ exercise }: { exercise: ExerciseId }) {
  const [entries, setEntries] = useState<ReturnType<typeof sample>>();
  const name = registry[exercise].name;
  const close = () => setEntries(undefined);
  useBackLayer(!!entries, close);
  return (
    <>
      <button
        type="button"
        className="exercise-preview-link"
        aria-label={`Preview ${name}`}
        aria-haspopup="dialog"
        onClick={() => setEntries(sample())}
      >
        {name} <Eye size={15} aria-hidden="true" />
      </button>
      {entries && (
        <Dialog open title={name} onOpenChange={close} className="exercise-sample">
          <QuestionPreview
            entries={entries.filter((e) => e.id === exercise)}
            selected={exercise}
            onSelect={() => {}}
          />
        </Dialog>
      )}
    </>
  );
}
