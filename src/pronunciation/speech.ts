import type { PronunciationPreferences } from '../domain/models';
import { neuralAudio, type AudioSource } from './neural';

export const localJapaneseVoices = (voices: SpeechSynthesisVoice[]) =>
  voices.filter((voice) => voice.localService && /^ja(?:[-_]|$)/i.test(voice.lang));
export const chooseVoice = (voices: SpeechSynthesisVoice[], preferred: string) => {
  const local = localJapaneseVoices(voices);
  return local.find((v) => v.voiceURI === preferred) ?? local[0];
};

/** A single cancellable utterance; no remote fallback and no playback queue. */
export class PronunciationService {
  private listeners = new Set<() => void>();
  private current?: SpeechSynthesisUtterance;
  private request?: AbortController;
  private media?: HTMLAudioElement;
  private mediaUrl = '';
  private pendingKey = '';
  private state = {
    voices: [] as SpeechSynthesisVoice[],
    supported: false,
    active: '',
    error: '',
    lastSource: '',
    fallbackReason: '',
    lastVoice: '',
  };
  constructor(
    private synth?: SpeechSynthesis,
    private Utterance?: typeof SpeechSynthesisUtterance,
  ) {
    this.state.supported = !!(synth && Utterance);
    this.refresh();
    synth?.addEventListener('voiceschanged', this.refresh);
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(change: Partial<typeof this.state>) {
    this.state = { ...this.state, ...change };
    this.listeners.forEach((listener) => listener());
  }
  refresh = () => {
    const voices = this.synth?.getVoices() ?? [];
    if (
      this.current?.voice &&
      !voices.some((v) => v.localService && v.voiceURI === this.current?.voice?.voiceURI)
    )
      this.cancel();
    this.update({ voices: localJapaneseVoices(voices) });
  };
  cancelMatching = (key: string) => {
    if (key && this.pendingKey.startsWith(key)) this.cancel();
  };
  cancel = () => {
    this.pendingKey = '';
    this.request?.abort();
    this.request = undefined;
    if (this.media) {
      this.media.pause();
      this.media.removeAttribute('src');
      this.media = undefined;
    }
    if (this.mediaUrl) {
      URL.revokeObjectURL(this.mediaUrl);
      this.mediaUrl = '';
    }
    const current = this.current;
    this.current = undefined;
    if (current) this.synth?.cancel();
    this.update({ active: '' });
  };
  play(
    text: string,
    key: string,
    preferences: PronunciationPreferences,
    allowed: () => boolean = () => true,
    onStart?: () => void,
    onEnd?: () => void,
    source?: AudioSource,
  ) {
    if (
      preferences.enabled &&
      allowed() &&
      text.trim() &&
      preferences.provider !== 'local' &&
      typeof Audio !== 'undefined'
    ) {
      this.cancel();
      const request = new AbortController();
      this.request = request;
      this.pendingKey = key;
      let origin = '';
      let reason = '';
      const fallback = (why: string) => {
        if (request.signal.aborted || this.request !== request || !allowed()) return;
        this.play(text, key, { ...preferences, provider: 'local' }, allowed, onStart, onEnd);
        this.update({ lastSource: 'Local fallback', fallbackReason: why });
      };
      void neuralAudio(
        text,
        preferences.neuralVoice ?? 'ja-JP-NanamiNeural',
        request.signal,
        source,
        (value, why) => {
          origin = value;
          reason = why;
        },
      )
        .then((blob) => {
          if (request.signal.aborted || this.request !== request || !allowed()) return;
          if (!blob) {
            fallback(reason || 'Neural audio unavailable.');
            return;
          }
          const media = new Audio();
          this.media = media;
          this.mediaUrl = URL.createObjectURL(blob);
          media.src = this.mediaUrl;
          media.playbackRate = preferences.rate;
          let began = false;
          media.onplaying = () => {
            if (this.media !== media) return;
            if (!allowed()) {
              this.cancel();
              return;
            }
            this.update({
              active: key,
              error: '',
              lastSource: origin,
              fallbackReason: '',
              lastVoice: preferences.neuralVoice ?? 'ja-JP-NanamiNeural',
            });
            if (!began) {
              began = true;
              onStart?.();
            }
          };
          media.onended = () => {
            if (this.media === media) {
              this.cancel();
              if (allowed()) onEnd?.();
            }
          };
          const failed = (error?: unknown) => {
            if (request.signal.aborted || this.media !== media || !allowed()) return;
            if (error instanceof DOMException && error.name === 'NotAllowedError') {
              this.cancel();
              this.update({
                error: 'Browser blocked neural playback. Use the pronunciation button to retry.',
                lastSource: '',
                fallbackReason: 'Browser playback permission required.',
              });
              return;
            }
            fallback('Neural recording playback failed.');
          };
          media.onerror = () => failed();
          void media.play().catch(failed);
        })
        .catch(() => fallback('Neural request failed or timed out.'));
      return true;
    }
    if (!preferences.enabled || !allowed() || !text.trim() || !this.synth || !this.Utterance)
      return false;
    const voice = chooseVoice(this.synth.getVoices(), preferences.voiceURI);
    if (!voice) {
      this.refresh();
      this.update({ error: 'No local Japanese fallback voice is available.' });
      return false;
    }
    this.cancel();
    this.pendingKey = key;
    this.update({ lastSource: 'Local voice', fallbackReason: '', lastVoice: voice.name });
    let utterance: SpeechSynthesisUtterance;
    try {
      utterance = new this.Utterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = Math.max(0.6, Math.min(1.3, preferences.rate));
    } catch {
      this.update({ error: 'Playback failed. Check the voice in Settings.' });
      return false;
    }
    utterance.onstart = () => {
      if (this.current !== utterance) return;
      if (!allowed()) {
        this.cancel();
        return;
      }
      this.update({ active: key });
      onStart?.();
    };
    utterance.onend = () => {
      if (this.current === utterance) {
        this.current = undefined;
        this.update({ active: '' });
        if (allowed()) onEnd?.();
      }
    };
    utterance.onerror = (event) => {
      if (this.current !== utterance) return;
      this.current = undefined;
      this.update({
        active: '',
        error: ['canceled', 'interrupted'].includes(event.error)
          ? ''
          : 'Playback failed. Try again or check the voice in Settings.',
      });
    };
    this.current = utterance;
    this.update({ error: '' });
    try {
      this.synth.speak(utterance);
      return true;
    } catch {
      this.current = undefined;
      this.update({ active: '', error: 'Playback failed. Check the voice in Settings.' });
      return false;
    }
  }
  dispose() {
    this.cancel();
    this.synth?.removeEventListener('voiceschanged', this.refresh);
  }
}
export const speech = new PronunciationService(
  typeof window !== 'undefined' ? window.speechSynthesis : undefined,
  typeof SpeechSynthesisUtterance !== 'undefined' ? SpeechSynthesisUtterance : undefined,
);
