import { useShortcutLabel } from '../practice/shortcuts';
import { useEffect } from 'react';
import { useApp } from '../app/context';
import { Button, Field } from '../components/ui';
import { db } from '../db/database';
import { defaultPronunciation, type PronunciationPreferences } from '../domain/models';
import { useSpeech } from './Pronunciation';
import { speech } from './speech';
import { AudioStorage } from './AudioStorage';

export function PronunciationSettings() {
  const key = useShortcutLabel();
  const { settings, run } = useApp();
  const value = settings.pronunciation ?? defaultPronunciation;
  const state = useSpeech();
  useEffect(() => {
    speech.refresh();
  }, []);
  function save(change: Partial<PronunciationPreferences>) {
    speech.cancel();
    void run(() =>
      db.transaction('rw', db.settings, async () => {
        const current = await db.settings.get('user');
        await db.settings.update('user', {
          pronunciation: { ...(current?.pronunciation ?? defaultPronunciation), ...change },
        });
      }),
    );
  }
  return (
    <>
      <section className="panel stack">
        <h2>Pronunciation</h2>
        <Field label="Provider">
          <select
            value={value.provider ?? 'neural'}
            onChange={(e) => save({ provider: e.target.value as 'neural' | 'local' })}
          >
            <option value="neural">Neural audio with local fallback</option>
            <option value="local">Local Japanese browser voice</option>
          </select>
        </Field>
        {value.provider !== 'local' && (
          <Field label="Neural Japanese voice">
            <select
              value={value.neuralVoice ?? 'ja-JP-NanamiNeural'}
              onChange={(e) =>
                save({ neuralVoice: e.target.value as 'ja-JP-NanamiNeural' | 'ja-JP-KeitaNeural' })
              }
            >
              <option value="ja-JP-NanamiNeural">Nanami</option>
              <option value="ja-JP-KeitaNeural">Keita</option>
            </select>
          </Field>
        )}
        <label className="check-line">
          <input
            type="checkbox"
            checked={value.enabled}
            onChange={(e) => save({ enabled: e.target.checked })}
          />
          Enable pronunciation controls
        </label>
        {!state.supported ? (
          <p>
            Local browser speech is unavailable. Cached or configured neural audio remains
            available.
          </p>
        ) : !state.voices.length ? (
          <p>
            No local Japanese voice found. Cached or configured neural audio can still play. A
            Japanese system voice provides offline fallback.
          </p>
        ) : null}
        <Field label="Japanese voice">
          <select
            value={state.voices.some((v) => v.voiceURI === value.voiceURI) ? value.voiceURI : ''}
            disabled={!value.enabled || !state.voices.length}
            onChange={(e) => save({ voiceURI: e.target.value })}
          >
            <option value="">Automatic (local Japanese)</option>
            {state.voices.map((voice) => (
              <option key={voice.voiceURI} value={voice.voiceURI}>
                {voice.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={`Playback speed · ${value.rate.toFixed(1)}×`}>
          <input
            type="range"
            min="0.6"
            max="1.3"
            step="0.1"
            value={value.rate}
            disabled={!value.enabled}
            onChange={(e) => save({ rate: Number(e.target.value) })}
          />
        </Field>
        <Button
          variant="secondary"
          disabled={!value.enabled}
          onClick={() => speech.play('日本語を勉強しています。', 'test', value)}
        >
          Test voice
        </Button>
        <label className="check-line">
          <input
            type="checkbox"
            checked={value.autoWord}
            disabled={!value.enabled}
            onChange={(e) => save({ autoWord: e.target.checked })}
          />
          Automatically pronounce words after reveal
        </label>
        <label className="check-line">
          <input
            type="checkbox"
            checked={value.autoSentence}
            disabled={!value.enabled}
            onChange={(e) => save({ autoSentence: e.target.checked })}
          />
          Automatically pronounce example sentences
        </label>
        {state.lastSource && (
          <p>
            Last playback: {state.lastSource}
            {state.lastVoice ? ' \u00b7 ' + state.lastVoice : ''}.
          </p>
        )}
        {state.fallbackReason && <p>{state.fallbackReason}</p>}
        {state.error && <p role="status">{state.error}</p>}
        <p className="muted">
          {key('audio') || 'The pronunciation control'} replays the current word. Synthetic speech
          may mispronounce words or pitch accent.
        </p>
        <details open={value.provider === 'local' && !state.voices.length}>
          <summary>Install a Japanese voice on Windows</summary>
          <p>
            Windows Settings → Time & language → Language & region → Add a language → Japanese.
            Select Text-to-speech and install. For an existing Japanese language, open Language
            options to download speech support. Restart Chrome afterward.
          </p>
          <p>
            The initial Windows download needs an internet connection. Kotoba uses only local
            Japanese voices exposed by your browser for fallback. Neural recordings are generated on
            demand when configured and cached on this device for offline use.
          </p>
          <a
            href="https://support.microsoft.com/en-us/education/learning-accelerators/download-languages-and-voices-for-immersive-reader-read-mode-and-read-aloud"
            target="_blank"
            rel="noreferrer"
          >
            Microsoft voice installation instructions
          </a>
        </details>
      </section>
      <AudioStorage />
    </>
  );
}
