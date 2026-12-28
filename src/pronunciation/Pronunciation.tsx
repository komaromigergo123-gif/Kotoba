import { IconButton } from '../components/ui';
import { ShortcutKey } from '../practice/ShortcutKey';
import { useEffect, useId, useSyncExternalStore } from 'react';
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
  audioKey,
  allowed = () => true,
  onStart,
  play,
  source,
  shortcut = false,
  shortcutAction = 'audio',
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
  /** `sentenceAudio` buttons own their shortcut, so it exists exactly while they are shown. */
  shortcutAction?: 'audio' | 'sentenceAudio';
  answerInput?: boolean;
}) {
  const { settings } = useApp();
  const preferences = settings.pronunciation ?? defaultPronunciation;
  const instance = useId();
  const key = audioKey ?? `speaker:${instance}:${text}`;
  // Only the two affected speakers need to render when playback moves in a long list.
  const status = useSyncExternalStore(speech.subscribe, () => {
    const state = speech.snapshot();
    if (preferences.provider === 'local' && !(state.supported && state.voices.length))
      return 'unavailable';
    return state.active === key ? 'playing' : 'idle';
  });
  // Session and discovery keys are owned by their activity so autoplay and shortcuts share them.
  useEffect(() => {
    if (audioKey === undefined) return () => speech.cancelMatching(key);
  }, [audioKey, key]);
  if (!preferences.enabled || !allowed()) return null;
  const available = status !== 'unavailable';
  const start = () => {
    if (play) play();
    else speech.play(text, key, preferences, allowed, onStart, undefined, source);
  };
  return (
    <IconButton
      className="pronunciation-button"
      aria-label={label}
      aria-pressed={status === 'playing'}
      disabled={!available}
      tooltip={available ? label : 'No local Japanese voice. See Settings → Pronunciation.'}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        start();
      }}
    >
      <Volume2 size={19} />
      <ShortcutKey
        action={shortcutAction}
        active={shortcut && available}
        answerInput={answerInput}
      />
      {shortcutAction === 'sentenceAudio' && shortcut && available && (
        <SentenceShortcut play={start} />
      )}
    </IconButton>
  );
}

function SentenceShortcut({ play }: { play: () => void }) {
  useShortcuts({ sentenceAudio: play });
  return null;
}

/** One primary shortcut per active question, with composition and navigation cleanup. */
export function usePrimaryAudio(key: string, play: () => void) {
  useShortcuts({ audio: key ? play : undefined });
  useEffect(() => () => speech.cancelMatching(key), [key]);
}
