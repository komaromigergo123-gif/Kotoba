import { useEffect } from 'react';
import { useApp } from '../app/context';
import { Button, Field, SectionDisclosure } from '../components/ui';
import { db } from '../db/database';
import { defaultPronunciation, type PronunciationPreferences } from '../domain/models';
import { useSpeech } from './Pronunciation';
import { speech } from './speech';
import { AudioStorage } from './AudioStorage';
import { RangeSlider } from '../components/RangeSlider';
import { useVoiceVolume, writeVolume } from './volume';

export function PronunciationSettings() {
  const { settings, run } = useApp();
  const value = settings.pronunciation ?? defaultPronunciation;
  const state = useSpeech();
  const volume = useVoiceVolume();
  const off = !value.enabled;
  // Voice installation guidance only where it applies (PA-12).
  const windows = /Windows/i.test(navigator.userAgent);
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
  const deviceVoice = (label: string) => (
    <Field label={label}>
      <select
        value={state.voices.some((v) => v.voiceURI === value.voiceURI) ? value.voiceURI : ''}
        disabled={off || !state.voices.length}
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
  );
  const voiceGuidance = !state.supported ? (
    <p className="muted">
      This browser has no speech voices. Cached or neural audio can still play.
    </p>
  ) : !state.voices.length ? (
    <p className="muted">
      No Japanese voice is installed on this device. Neural audio and cached recordings remain
      available.
      {windows && (
        <>
          {' '}
          <a
            className="inline-action"
            href="https://support.microsoft.com/en-us/education/learning-accelerators/download-languages-and-voices-for-immersive-reader-read-mode-and-read-aloud"
            target="_blank"
            rel="noreferrer"
          >
            How to install a Japanese voice on Windows
          </a>
        </>
      )}
    </p>
  ) : null;
  return (
    <>
      {/* Order (PA-12, v0.16.1): switch, Japanese voice, volume and speed, test, autoplay.
          Everything below the switch is disabled with it. */}
      <section className="panel stack pronunciation-settings">
        <h2>Pronunciation</h2>
        <label className="check-line">
          <input
            type="checkbox"
            checked={value.enabled}
            onChange={(e) => save({ enabled: e.target.checked })}
          />
          Enable pronunciation audio
        </label>
        {/* Japanese voice: the neural voice, or this device's voice when it is the only source
            (v0.16.1). Source and fallback live in Advanced audio settings. */}
        {value.provider !== 'local' ? (
          <Field label="Japanese voice">
            <select
              value={value.neuralVoice ?? 'ja-JP-NanamiNeural'}
              disabled={off}
              onChange={(e) =>
                save({ neuralVoice: e.target.value as 'ja-JP-NanamiNeural' | 'ja-JP-KeitaNeural' })
              }
            >
              <option value="ja-JP-NanamiNeural">Nanami</option>
              <option value="ja-JP-KeitaNeural">Keita</option>
            </select>
          </Field>
        ) : (
          deviceVoice('Japanese voice')
        )}
        {value.provider === 'local' && voiceGuidance}
        {/* The same device-local level as the Voice audio slider in the top bar (v0.14.10). */}
        <Field label={`Voice audio volume · ${volume}%`}>
          <RangeSlider
            min={0}
            max={100}
            step={5}
            value={volume}
            disabled={off}
            aria-valuetext={`${volume}%`}
            onValue={writeVolume}
          />
        </Field>
        <Field label={`Playback speed · ${value.rate.toFixed(1)}×`}>
          <RangeSlider
            min={0.6}
            max={1.3}
            step={0.1}
            value={value.rate}
            disabled={off}
            aria-valuetext={`${value.rate.toFixed(1)}×`}
            onValue={(rate) => save({ rate })}
          />
        </Field>
        <Button
          variant="secondary"
          disabled={off}
          onClick={() => speech.play('日本語を勉強しています。', 'test', value)}
        >
          Test voice
        </Button>
        <label className="check-line">
          <input
            type="checkbox"
            checked={value.autoWord}
            disabled={off}
            onChange={(e) => save({ autoWord: e.target.checked })}
          />
          Autoplay words after reveal
        </label>
        <label className="check-line">
          <input
            type="checkbox"
            checked={value.autoSentence}
            disabled={off}
            onChange={(e) => save({ autoSentence: e.target.checked })}
          />
          Autoplay example sentences
        </label>
        {state.fallbackReason && <p>{state.fallbackReason}</p>}
        {state.error && <p role="status">{state.error}</p>}
      </section>
      <SectionDisclosure
        title="Advanced audio settings"
        summary="Voice source, fallback voice, recordings on this device and generation usage"
      >
        <p className="muted">
          Your browser and device decide whether other music gets quieter during pronunciation.
          Voice volume only changes Kotoba’s audio.
        </p>
        <Field label="Voice source">
          <select
            value={value.provider ?? 'neural'}
            disabled={off}
            onChange={(e) => save({ provider: e.target.value as 'neural' | 'local' })}
          >
            <option value="neural">Neural voice with fallback</option>
            <option value="local">This device’s voice only</option>
          </select>
        </Field>
        {value.provider !== 'local' && (
          <>
            {deviceVoice('Fallback voice on this device')}
            {voiceGuidance}
          </>
        )}
        {state.lastSource && (
          <p className="muted">
            Last playback: {state.lastSource}
            {state.lastVoice ? ' \u00b7 ' + state.lastVoice : ''}.
          </p>
        )}
        <AudioStorage />
      </SectionDisclosure>
    </>
  );
}
