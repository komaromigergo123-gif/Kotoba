import { useEffect, useRef } from 'react';
import { useApp } from '../app/context';
import { defaultPronunciation, type Example, type Word } from '../domain/models';
import { speech } from './speech';
import { vocabularySpeech } from './policy';
import { PronunciationButton, usePrimaryAudio } from './Pronunciation';

export function useIntroductionAudio(word: Word | undefined, revealed: boolean, example?: Example) {
  const { settings } = useApp();
  const preferences = settings.pronunciation ?? defaultPronunciation;
  const play = () => {
    if (word) speech.play(vocabularySpeech(word), word.id, preferences);
  };
  usePrimaryAudio(word?.id ?? '', play);
  const played = useRef('');
  useEffect(() => {
    if (!word || !revealed || played.current === word.id) return;
    played.current = word.id;
    const sentence = () => {
      if (preferences.autoSentence && example)
        speech.play(example.japanese, example.id, preferences);
    };
    if (preferences.autoWord)
      speech.play(vocabularySpeech(word), word.id, preferences, undefined, undefined, sentence);
    else sentence();
  }, [word?.id, revealed]);
  return (text: string, kind: 'word' | 'sentence') => (
    <PronunciationButton
      text={text}
      audioKey={kind === 'word' ? word?.id : example?.id}
      label={kind === 'word' ? 'Pronounce word' : 'Pronounce sentence'}
    />
  );
}
