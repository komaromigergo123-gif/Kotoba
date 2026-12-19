import { useEffect, useRef } from 'react';
import { useApp } from '../app/context';
import { defaultPronunciation, type Session } from '../domain/models';
import { audioEligibility, audioIsAssistance, vocabularySpeech, type AudioKind } from './policy';
import { recordAudioAssistance } from './assistance';
import { PronunciationButton, usePrimaryAudio } from './Pronunciation';
import { speech } from './speech';
import { audioPrefetch, prefetchPlan } from './prefetch';
import { registry } from '../practice/exercises';
import type { AudioSource } from './neural';

export function useSessionAudio(session: Session, selectedId: string) {
  const { settings, run } = useApp();
  const latest = useRef(session);
  latest.current = session;
  const pending = useRef<Promise<unknown>>(Promise.resolve());
  const startedKeys = useRef(new Set<string>());
  const q = session.questions[session.index];
  // Cleanup belongs to the question even when it has no eligible primary shortcut.
  useEffect(() => () => speech.cancelMatching(`${q.id}:`), [q.id]);
  const preferences = settings.pronunciation ?? defaultPronunciation;
  // Prepare the recordings automatic audio will play for this and the next questions (v0.16.4).
  // The plan is replaced on every question and stopped when the session view closes.
  useEffect(() => {
    audioPrefetch.schedule(prefetchPlan(latest.current, preferences));
  }, [
    session.id,
    session.index,
    session.status,
    session.questions.length,
    preferences.enabled,
    preferences.provider,
    preferences.neuralVoice,
    preferences.autoWord,
    preferences.autoSentence,
  ]);
  useEffect(() => () => audioPrefetch.stop(), [session.id]);
  const canPlay = (id: string, kind: AudioKind) => audioEligibility(latest.current, q, id, kind);
  function play(
    text: string,
    id: string,
    kind: AudioKind,
    onEnd?: () => void,
    optionId?: string,
    optionSource?: AudioSource,
  ) {
    speech.play(
      text,
      audioKey(text, id, kind, optionId),
      preferences,
      () => canPlay(id, kind),
      () => {
        if (!audioIsAssistance(latest.current, q, id)) return;
        startedKeys.current.add(`${q.id}:${id}`);
        pending.current = run(() => recordAudioAssistance(session.id, q.id, id, kind));
      },
      onEnd,
      kind === 'word'
        ? {
            text: q.targets.find((w) => w.id === id)?.japanese ?? text,
            reading: q.targets.find((w) => w.id === id)?.reading,
          }
        : optionSource,
    );
  }
  function audioKey(text: string, id: string, kind: AudioKind, optionId?: string) {
    return `${q.id}:${kind}:${optionId ?? id}:${text}`;
  }
  function primary() {
    const target =
      q.exercise === 'matching' ? q.targets.find((w) => w.id === selectedId) : q.targets[0];
    if (target) play(vocabularySpeech(target), target.id, 'word');
  }
  const primaryTarget =
    q.exercise === 'matching' ? q.targets.find((w) => w.id === selectedId) : q.targets[0];
  usePrimaryAudio(primaryTarget && canPlay(primaryTarget.id, 'word') ? `${q.id}:` : '', primary);
  const revealed =
    !!session.feedback ||
    !!session.mentalRevealedIds?.includes(q.id) ||
    q.exercise === 'introduction';
  const autoKey = `${q.id}:${revealed}`;
  const autoPlayed = useRef('');
  useEffect(() => {
    if (!revealed || q.exercise === 'matching' || autoPlayed.current === autoKey) return;
    autoPlayed.current = autoKey;
    const target = q.targets.find((w) => w.id === session.feedback?.vocabularyId) ?? q.targets[0];
    const sentence = () => {
      if (preferences.autoSentence && q.example && canPlay(target.id, 'sentence'))
        play(q.example.japanese, target.id, 'sentence');
    };
    if (preferences.autoWord && canPlay(target.id, 'word'))
      play(vocabularySpeech(target), target.id, 'word', sentence);
    else sentence();
  }, [autoKey]);
  return {
    settled: () => pending.current,
    wasAssisted: (id: string) => startedKeys.current.has(`${q.id}:${id}`),
    button: (
      text: string,
      id = q.targets[0].id,
      kind: AudioKind = 'word',
      optionId?: string,
      optionSource?: AudioSource,
    ) => (
      <PronunciationButton
        text={text}
        audioKey={audioKey(text, id, kind, optionId)}
        label={
          kind === 'sentence'
            ? 'Pronounce sentence'
            : kind === 'option'
              ? 'Pronounce option'
              : 'Pronounce word'
        }
        shortcut={kind === 'sentence' || (kind === 'word' && id === primaryTarget?.id)}
        shortcutAction={kind === 'sentence' ? 'sentenceAudio' : 'audio'}
        answerInput={!session.feedback && registry[q.exercise].render === 'typing'}
        allowed={() => canPlay(id, kind)}
        play={() => play(text, id, kind, undefined, optionId, optionSource)}
      />
    ),
  };
}
