import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { z } from 'zod';
import { audioCache } from './neural';
import { Button, Field } from '../components/ui';
import { useApp } from '../app/context';
import { cloud } from '../sync/client';

const usageSchema = z.object({
  month: z.string(),
  characters: z.number().int().nonnegative(),
  calls: z.number().int().nonnegative(),
  allowance: z.number().int().nonnegative(),
});
export function AudioStorage() {
  const { run } = useApp();
  const stats = useLiveQuery(() => audioCache.stats().catch(() => null), []);
  const [usage, setUsage] = useState<z.infer<typeof usageSchema>>();
  const [error, setError] = useState('');
  useEffect(() => {
    const subscription = cloud?.auth.onAuthStateChange(() => {
      setUsage(undefined);
      setError('');
    });
    return () => subscription?.data.subscription.unsubscribe();
  }, []);
  return (
    <section className="panel stack">
      <h2>Audio storage</h2>
      {stats ? (
        <>
          <p>
            On this device: {stats.count.toLocaleString()} / 10,000 recordings ·{' '}
            {(stats.bytes / 1048576).toFixed(1)} MiB used
          </p>
          <Field label="Device cache storage limit">
            <select
              value={stats.limit}
              onChange={(e) => run(() => audioCache.setLimit(Number(e.target.value)))}
            >
              {[1, 32, 100, 250, 500].map((mb) => (
                <option key={mb} value={mb * 1048576}>
                  {mb} MiB
                </option>
              ))}
            </select>
          </Field>
          <Button
            variant="secondary"
            disabled={!stats.count}
            onClick={() => {
              if (
                confirm(
                  'Clear all cached audio on this device? Vocabulary, history and server usage are preserved.',
                )
              )
                void run(() => audioCache.clearAudio());
            }}
          >
            Clear audio cache
          </Button>
        </>
      ) : (
        <p>Audio storage information unavailable.</p>
      )}
      <p className="muted">
        Recordings stay on this device and are excluded from sync and learning backups. Larger
        storage does not increase generation quotas.
      </p>
      {cloud && (
        <>
          <h3>Account generation usage</h3>
          <Button
            variant="secondary"
            onClick={async () => {
              setError('');
              setUsage(undefined);
              try {
                const {
                  data: { session },
                } = await cloud!.auth.getSession();
                if (!session) throw new Error('Sign in to Supabase to view account usage.');
                const { data, error } = await cloud!.rpc('japanese_audio_usage');
                const current = await cloud!.auth.getSession();
                if (current.data.session?.user.id !== session.user.id)
                  throw new Error('Account changed. Refresh usage again.');
                if (error)
                  throw new Error(
                    'Usage unavailable. Deploy migration 202611290002_learning_v060.sql if not yet installed.',
                  );
                setUsage(usageSchema.parse(data));
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Usage unavailable.');
              }
            }}
          >
            Refresh account usage
          </Button>
          {usage && (
            <p>
              {usage.month} (UTC) · {usage.characters.toLocaleString()} characters reserved in{' '}
              {usage.calls.toLocaleString()} requests ·{' '}
              {Math.max(0, usage.allowance - usage.characters).toLocaleString()} /{' '}
              {usage.allowance.toLocaleString()} account allowance remaining. Reservations include
              failed generation. The project quota can limit generation earlier.
            </p>
          )}
          {error && <p role="status">{error}</p>}
        </>
      )}
    </section>
  );
}
