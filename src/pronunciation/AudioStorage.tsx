import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { z } from 'zod';
import { audioCache } from './neural';
import { noteAccountUsage } from './capacity';
import { Button, Field } from '../components/ui';
import { useConfirm } from '../components/ConfirmDialog';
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
  const [confirm, confirmation] = useConfirm();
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
    <div className="stack">
      {confirmation}
      <h3>Recordings on this device</h3>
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
            onClick={() =>
              void confirm({
                title: 'Clear all cached audio on this device?',
                message: 'Vocabulary, history and server usage are preserved.',
                confirmLabel: 'Clear audio cache',
                destructive: true,
                action: () => run(() => audioCache.clearAudio()),
              })
            }
          >
            Clear audio cache
          </Button>
        </>
      ) : (
        <p>Audio storage information unavailable.</p>
      )}
      <p className="muted">
        Audio stays on this device, outside sync and backups. Cache size does not change generation
        quotas.
      </p>
      {cloud && (
        <>
          <h3>Neural voice generation</h3>
          <p className="muted">
            New neural recordings count toward your account’s monthly generation allowance. Checking
            asks the server once; nothing else is sent.
          </p>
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
                  throw new Error('Account changed. Check usage again.');
                if (error)
                  throw new Error(
                    'Usage unavailable. Deploy migration 202611290002_learning_v060.sql if not yet installed.',
                  );
                const checked = usageSchema.parse(data);
                setUsage(checked);
                noteAccountUsage(checked.characters);
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Usage unavailable.');
              }
            }}
          >
            Check generation usage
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
    </div>
  );
}
