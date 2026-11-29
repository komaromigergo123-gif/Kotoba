import { useEffect, useSyncExternalStore } from 'react';
import { Volume2 } from 'lucide-react';
import { useApp } from '../app/context';
import { defaultPronunciation } from '../domain/models';
import { speech } from './speech';
import { useShortcuts } from '../practice/shortcuts';

export const useSpeech = () => useSyncExternalStore(speech.subscribe, speech.snapshot);
export function PronunciationButton({
  text,
  label = 'Pronounce word',
  audioKey = text,
  allowed = () => true,
  onStart,
  play,
}: {
  text: string;
  label?: string;
  audioKey?: string;
  allowed?: () => boolean;
  onStart?: () => void;
  play?: () => void;
}) {
  const { settings } = useApp();
  const preferences = settings.pronunciation ?? defaultPronunciation;
  const state = useSpeech();
  if (!preferences.enabled || !allowed()) return null;
  const available = state.supported && !!state.voices.length;
  return (
    <button
      type="button"
      className={`pronunciation-button ${state.active === audioKey ? 'playing' : ''}`}
      aria-label={label}
      aria-pressed={state.active === audioKey}
      disabled={!available}
      title={available ? label : 'No local Japanese voice. See Settings → Pronunciation.'}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (play) play();
        else speech.play(text, audioKey, preferences, allowed, onStart);
      }}
    >
      <Volume2 size={19} />
    </button>
  );
}

/** One primary shortcut per active question, with composition and navigation cleanup. */
export function usePrimaryAudio(key: string, play: () => void) {
  useShortcuts({ audio: key ? play : undefined });
  useEffect(() => () => speech.cancel(), [key]);
}
