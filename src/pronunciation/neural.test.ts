import { expect, it, vi } from 'vitest';
import {
  handleAudio,
  type AudioDependencies,
} from '../../supabase/functions/japanese-audio/handler';
import { AudioCache, recordingKey } from './neural';
import { speechRequest } from '../../supabase/functions/japanese-audio/ssml';
it('escapes SSML and rejects unapproved voices, empty and oversized requests', () => {
  expect(speechRequest({ text: '<日本語 & "test">', voice: 'ja-JP-NanamiNeural' }).ssml).toContain(
    '&lt;日本語 &amp; &quot;test&quot;&gt;',
  );
  for (const input of [
    { text: '', voice: 'ja-JP-NanamiNeural' },
    { text: 'a'.repeat(501), voice: 'ja-JP-NanamiNeural' },
    { text: '日本語', voice: 'injected" voice' },
  ])
    expect(() => speechRequest(input)).toThrow();
});
it('persists bounded audio independently of learning data and keys voice/configuration', async () => {
  const cache = new AudioCache('synthetic-audio-test');
  const key = recordingKey('さいかい', 'ja-JP-NanamiNeural');
  expect(key).not.toBe(recordingKey('さいかい', 'ja-JP-KeitaNeural'));
  expect(recordingKey('はし', 'ja-JP-NanamiNeural', { text: '橋', reading: 'はし' })).not.toBe(
    recordingKey('はし', 'ja-JP-NanamiNeural', { text: '箸', reading: 'はし' }),
  );
  await cache.saveAudio(key, new Blob(['synthetic recording'], { type: 'audio/mpeg' }));
  cache.close();
  await cache.open();
  expect((await cache.getAudio(key))?.size).toBe(19);
  await cache.recordings.bulkPut(
    Array.from({ length: 305 }, (_, i) => ({
      key: `synthetic-${i}`,
      blob: new Blob(['x']),
      bytes: 1,
      used: i,
    })),
  );
  await cache.saveAudio('latest', new Blob(['new']));
  expect(await cache.recordings.count()).toBeLessThanOrEqual(300);
  await cache.delete();
});
it('authenticates audio before quota reservation and synthesis, and fails closed', async () => {
  const reserve = vi.fn(async () => true),
    synthesize = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
  const deps: AudioDependencies = {
    origins: ['http://127.0.0.1:4173'],
    configured: true,
    authenticate: vi.fn(async (token) => (token === 'Bearer valid' ? { reserve } : null)),
    synthesize,
  };
  const request = (
    token?: string,
    body = JSON.stringify({ text: 'さいかい', voice: 'ja-JP-NanamiNeural' }),
  ) =>
    new Request('https://synthetic.test/audio', {
      method: 'POST',
      headers: token ? { Authorization: token } : {},
      body,
    });
  expect((await handleAudio(request(), deps)).status).toBe(401);
  expect((await handleAudio(request('Bearer anonymous'), deps)).status).toBe(401);
  expect(reserve).not.toHaveBeenCalled();
  expect(synthesize).not.toHaveBeenCalled();
  expect((await handleAudio(request('Bearer valid', 'x'.repeat(8193)), deps)).status).toBe(413);
  expect((await handleAudio(request('Bearer valid'), deps)).headers.get('Content-Type')).toBe(
    'audio/mpeg',
  );
  expect(reserve).toHaveBeenCalledWith(4);
  reserve.mockResolvedValueOnce(false);
  expect((await handleAudio(request('Bearer valid'), deps)).status).toBe(429);
  expect(synthesize).toHaveBeenCalledTimes(1);
});
