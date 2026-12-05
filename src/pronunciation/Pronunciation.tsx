import { IconButton } from '../components/ui';
import { ShortcutKey } from '../practice/ShortcutKey';
import { useEffect, useSyncExternalStore } from 'react';
import { Volume2 } from 'lucide-react';
import { useApp } from '../app/context';
import { defaultPronunciation } from '../domain/models';
import { speech } from './speech';
import type { AudioSource } from './neural';
import { useShortcuts } from '../practice/shortcuts';

export const useSpeech = () => useSyncExternalStore(speech.subscribe, speech.snapshot);
export function PronunciationButton({
  text,
  label = 'Pronounce word',
  audioKey = text,
  allowed = () => true,
  onStart,
  play,
  source,
  shortcut = false,
  answerInput = false,
}: {
  text: string;
  label?: string;
  audioKey?: string;
  allowed?: () => boolean;
  onStart?: () => void;
  play?: () => void;
  source?: AudioSource;
  shortcut?: boolean;
  answerInput?: boolean;
}) {
  const { settings } = useApp();
  const preferences = settings.pronunciation ?? defaultPronunciation;
  const state = useSpeech();
  if (!preferences.enabled || !allowed()) return null;
  const available = preferences.provider !== 'local' || (state.supported && !!state.voices.length);
  return (
    <IconButton
      className={`pronunciation-button ${state.active === audioKey ? 'playing' : ''}`}
      aria-label={label}
      aria-pressed={state.active === audioKey}
      disabled={!available}
      tooltip={available ? label : 'No local Japanese voice. See Settings → Pronunciation.'}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (play) play();
        else speech.play(text, audioKey, preferences, allowed, onStart, undefined, source);
      }}
    >
      <Volume2 size={19} />
      <ShortcutKey action="audio" active={shortcut && available} answerInput={answerInput} />
    </IconButton>
  );
}

/** One primary shortcut per active question, with composition and navigation cleanup. */
export function usePrimaryAudio(key: string, play: () => void) {
  useShortcuts({ audio: key ? play : undefined });
  useEffect(() => () => speech.cancelMatching(key), [key]);
}
