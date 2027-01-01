import { afterEach, expect, it, vi } from 'vitest';
import { answerSound, stopAnswerSound } from './sound';
import { PronunciationService } from '../pronunciation/speech';
import { defaultPronunciation } from '../domain/models';

class Context {
  static made: Context[] = [];
  constructor() {
    Context.made.push(this);
  }
  state = 'suspended';
  currentTime = 0;
  resume = () => new Promise(() => {});
  close = vi.fn(async () => {});
  tone = {
    frequency: { setValueAtTime: vi.fn() },
    connect: () => ({ connect: vi.fn() }),
    start: vi.fn(),
    stop: vi.fn(),
    onended: undefined as undefined | (() => void),
  };
  createOscillator = () => this.tone;
  createGain = () => ({ gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } });
}
afterEach(() => {
  stopAnswerSound();
  Context.made = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('releases tones on end, replacement and denied resume, ignoring stale callbacks', () => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', Context);
  answerSound(true);
  answerSound(false);
  const [first, second] = Context.made;
  expect(first.close).toHaveBeenCalledTimes(1);
  first.tone.onended?.();
  expect(second.close).not.toHaveBeenCalled();
  second.tone.onended?.();
  expect(second.close).toHaveBeenCalledTimes(1);
  answerSound(true);
  vi.advanceTimersByTime(1000);
  expect(Context.made[2].close).toHaveBeenCalledTimes(1);
});
it('gives pronunciation priority and stays quiet while hidden', () => {
  vi.stubGlobal('AudioContext', Context);
  answerSound(true);
  const service = new PronunciationService();
  service.play('みず', 'word', { ...defaultPronunciation, provider: 'local' });
  expect(Context.made[0].close).toHaveBeenCalledTimes(1);
  vi.stubGlobal('document', { hidden: true });
  answerSound(true);
  expect(Context.made).toHaveLength(1);
  expect(service.play('みず', 'word', defaultPronunciation)).toBe(false);
});
