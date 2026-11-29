import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import { handleAudio } from './handler.ts';

const region = Deno.env.get('AZURE_SPEECH_REGION'),
  key = Deno.env.get('AZURE_SPEECH_KEY');
Deno.serve((req) =>
  handleAudio(req, {
    origins: (Deno.env.get('ALLOWED_ORIGINS') ?? 'http://127.0.0.1:4173')
      .split(',')
      .map((s) => s.trim()),
    configured: !!(region && /^[a-z0-9]+$/.test(region) && key),
    async authenticate(authorization) {
      const client = createClient(
        Deno.env.get('SUPABASE_URL')!,
        Deno.env.get('SUPABASE_ANON_KEY')!,
        {
          global: { headers: { Authorization: authorization } },
          auth: { persistSession: false },
        },
      );
      const {
        data: { user },
        error,
      } = await client.auth.getUser();
      if (error || !user || user.is_anonymous) return null;
      return {
        async reserve(characters) {
          const { data, error } = await client.rpc('reserve_japanese_audio', { characters });
          if (error) throw error;
          return data === true;
        },
      };
    },
    synthesize(ssml) {
      return fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
        method: 'POST',
        signal: AbortSignal.timeout(12000),
        headers: {
          'Ocp-Apim-Subscription-Key': key!,
          'Content-Type': 'application/ssml+xml',
          'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
          'User-Agent': 'Kotoba',
        },
        body: ssml,
      });
    },
  }),
);
