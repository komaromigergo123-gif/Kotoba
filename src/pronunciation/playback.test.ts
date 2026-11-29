import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PronunciationService } from './speech';
import { neuralAudio } from './neural';
import { defaultPronunciation } from '../domain/models';
vi.mock('./neural', () => ({ neuralAudio: vi.fn() }));
const neural = vi.mocked(neuralAudio);
class Media {
  static instances: Media[] = [];
  static blocked = false;
  src = '';
  playbackRate = 1;
  onplaying?: () => void;
  onended?: () => void;
  onerror?: () => void;
  pause = vi.fn();
  removeAttribute = vi.fn();
  constructor() {
    Media.instances.push(this);
  }
  async play() {
    if (Media.blocked) throw new DOMException('Synthetic permission rejection', 'NotAllowedError');
    this.onplaying?.();
  }
}
class Utterance {
  constructor(public text: string) {}
}
const speak = vi.fn();
let service: PronunciationService;
beforeEach(() => {
  Media.instances = [];
  Media.blocked = false;
  speak.mockClear();
  neural.mockReset();
  vi.stubGlobal('Audio', Media);
  service = new PronunciationService(
    {
      getVoices: () => [{ localService: true, lang: 'ja-JP', name: 'Synthetic Japanese' }],
      speak,
      cancel: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as SpeechSynthesis,
    Utterance as unknown as typeof SpeechSynthesisUtterance,
  );
});
afterEach(() => {
  service.dispose();
  vi.unstubAllGlobals();
});
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
it('uses the selected neural voice for introduction and session keys, retaining cache source diagnostics', async () => {
  neural.mockImplementation(async (_text, _voice, _signal, _source, report) => {
    report?.('Neural cache', '');
    return new Blob(['synthetic']);
  });
  const prefs = {
    ...defaultPronunciation,
    provider: 'neural' as const,
    neuralVoice: 'ja-JP-KeitaNeural' as const,
  };
  const start = vi.fn();
  service.play('はし', 'discovery-word', prefs, undefined, start, undefined, {
    text: '橋',
    reading: 'はし',
  });
  await settled();
  expect(service.snapshot()).toMatchObject({
    lastSource: 'Neural cache',
    lastVoice: 'ja-JP-KeitaNeural',
  });
  expect(start).toHaveBeenCalledTimes(1);
  service.play('はし', 'question:word:id', prefs, undefined, start);
  service.cancelMatching('');
  service.cancelMatching('discovery-word');
  await settled();
  Media.instances[0].onplaying?.(); // A queued event from the canceled recording is harmless.
  expect(service.snapshot().active).toBe('question:word:id');
  expect(neural.mock.calls.map((c) => c[1])).toEqual(['ja-JP-KeitaNeural', 'ja-JP-KeitaNeural']);
  expect(speak).not.toHaveBeenCalled();
});
it('keeps blocked neural autoplay explicit and allows a manual neural retry', async () => {
  neural.mockImplementation(async (_t, _v, _s, _a, report) => {
    report?.('Azure', '');
    return new Blob(['synthetic']);
  });
  Media.blocked = true;
  const start = vi.fn();
  service.play('日本語', 'word', defaultPronunciation, undefined, start);
  await settled();
  expect(service.snapshot().error).toContain('Browser blocked');
  expect(speak).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
  Media.blocked = false;
  service.play('日本語', 'word', defaultPronunciation, undefined, start);
  await settled();
  expect(service.snapshot()).toMatchObject({ lastSource: 'Azure', error: '' });
  expect(start).toHaveBeenCalledTimes(1);
});
it('reports a safe offline fallback reason and never falls back for canceled requests', async () => {
  neural.mockImplementation(async (_t, _v, _s, _a, report) => {
    report?.('', 'Offline; recording not cached.');
    return undefined;
  });
  service.play('日本語', 'word', defaultPronunciation);
  await settled();
  expect(service.snapshot()).toMatchObject({
    lastSource: 'Local fallback',
    fallbackReason: 'Offline; recording not cached.',
  });
  expect(speak).toHaveBeenCalledTimes(1);
  service.play('日本語', 'next', defaultPronunciation);
  service.cancelMatching('next');
  await settled();
  expect(speak).toHaveBeenCalledTimes(1);
});
