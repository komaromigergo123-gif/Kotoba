import { speechRequest } from './ssml.ts';
export interface AudioDependencies {
  origins: string[];
  configured: boolean;
  authenticate(token: string): Promise<null | { reserve(characters: number): Promise<boolean> }>;
  synthesize(ssml: string): Promise<Response>;
}
export async function handleAudio(req: Request, deps: AudioDependencies) {
  const origin = req.headers.get('Origin') ?? '';
  const cors = {
    'Access-Control-Allow-Origin': deps.origins.includes(origin) ? origin : '',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
    'Cache-Control': 'no-store',
  };
  const reply = (message: string, status: number) =>
    new Response(message, { status, headers: cors });
  if (origin && !deps.origins.includes(origin)) return reply('Origin denied', 403);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply('POST required', 405);
  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return reply('Authentication required', 401);
  try {
    const account = await deps.authenticate(authorization);
    if (!account) return reply('Authentication required', 401);
    if (!deps.configured) return reply('Neural audio not configured', 503);
    const reader = req.body?.getReader();
    if (!reader) return reply('Missing body', 400);
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 8192) {
        await reader.cancel();
        return reply('Body too large', 413);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    let speech: ReturnType<typeof speechRequest>;
    try {
      speech = speechRequest(JSON.parse(new TextDecoder().decode(bytes)));
    } catch {
      return reply('Invalid speech request', 400);
    }
    if (!(await account.reserve(speech.characters)))
      return reply('Audio quota reached; use cached or local audio', 429);
    const response = await deps.synthesize(speech.ssml);
    if (!response.ok) return reply('Neural audio unavailable', response.status === 429 ? 429 : 502);
    const audio = await response.arrayBuffer();
    if (audio.byteLength > 1024 * 1024) return reply('Audio response too large', 502);
    return new Response(audio, { headers: { ...cors, 'Content-Type': 'audio/mpeg' } });
  } catch {
    return reply('Neural audio unavailable', 502);
  }
}
