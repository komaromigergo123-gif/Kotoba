// Audit diagnostic (2026-12-10): CPU cost of the whole-library undo guard. readUndoGuard reads and
// stable-stringifies every word, pack and sentence. It runs when an answer checkpoint is saved, in
// the Undo button's live query (which re-runs whenever those tables or the checkpoint change) and
// once per checkpoint in createBackup, which every non-idle sync cycle calls. Node timing of the
// pure computation only (no IndexedDB); a phone CPU is typically several times slower.
import { expect, it } from 'vitest';
import { starterWords } from '../../../src/domain/starter';
import type { Example } from '../../../src/domain/models';
import { undoGuard } from '../../../src/practice/undo';

it('measures undoGuard on synthetic 1,000- and 5,000-word libraries', () => {
  const base = starterWords();
  for (const size of [1000, 5000]) {
    const words = Array.from({ length: size }, (_, i) => ({
      ...base[i % base.length],
      id: `w-${i}`,
      notes: 'Synthetic note for size realism.',
      packIds: ['p'],
    }));
    const examples: Example[] = words.slice(0, Math.round(size / 2)).map((w, i) => ({
      id: `e-${i}`,
      japanese: `${w.japanese}を毎日練習します。`,
      translation: `I practise ${w.meanings[0]} every day.`,
      vocabularyIds: [w.id],
      targetVocabularyId: w.id,
      targetSurface: w.japanese,
      contextMeanings: [w.meanings[0]],
      segments: [
        { text: w.japanese, blank: true, acceptedAnswers: [w.japanese] },
        { text: 'を毎日練習します。', blank: false, acceptedAnswers: [] },
      ],
    }));
    const packs = [{ id: 'p', name: 'Synthetic', description: '', starter: false }];
    const bytes = JSON.stringify([words, packs, examples]).length;
    undoGuard(words, packs, examples); // warm up
    const runs = 10;
    const start = performance.now();
    for (let i = 0; i < runs; i++) undoGuard(words, packs, examples);
    const ms = (performance.now() - start) / runs;
    console.log(
      `${size} words + ${examples.length} sentences (${bytes} bytes): ${ms.toFixed(1)} ms per guard`,
    );
    expect(ms).toBeGreaterThan(0);
  }
});
