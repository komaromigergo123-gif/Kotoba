import { z } from 'zod';
import { cloud } from '../sync/client';
import { requestDeadline } from '../app/deadline';
import {
  monthlyUsage,
  MONTHLY_CHARACTERS,
  noteAccountUsage,
  noteUsageCheck,
  PREFETCH_MONTH_SHARE,
  savesData,
  usageCheckedAt,
} from './capacity';

/** The account's neural generation this month, from its existing usage function. */
export const usageSchema = z.object({
  month: z.string(),
  characters: z.number().int().nonnegative(),
  calls: z.number().int().nonnegative(),
  allowance: z.number().int().nonnegative(),
});

/** How often preparation may ask: rarely while there is room, a little more near the limit. */
export const USAGE_CHECK_MS = 6 * 60 * 60_000;
export const USAGE_CHECK_NEAR_MS = 30 * 60_000;

let pending: Promise<void> | undefined;
/**
 * Count what the account's other devices generated (v0.17.1). Asked at most every few hours per
 * device, across its tabs, only while there is audio to prepare; never for playback. A failure
 * keeps this device's own estimate and is asked again at the next interval.
 */
export function refreshAccountUsage(now = Date.now()) {
  const near = monthlyUsage(now) >= (MONTHLY_CHARACTERS * PREFETCH_MONTH_SHARE) / 2;
  const elapsed = now - usageCheckedAt(now);
  if (
    pending ||
    !cloud?.rpc ||
    savesData() ||
    !navigator.onLine ||
    (elapsed >= 0 && elapsed < (near ? USAGE_CHECK_NEAR_MS : USAGE_CHECK_MS))
  )
    return pending ?? Promise.resolve();
  const client = cloud;
  pending = (async () => {
    const deadline = requestDeadline(8000);
    try {
      const { data: before } = await client.auth.getSession();
      if (!before.session) return;
      noteUsageCheck(now);
      const started = monthlyUsage();
      const { data, error } = await client.rpc('japanese_audio_usage').abortSignal(deadline.signal);
      const { data: after } = await client.auth.getSession();
      if (error || after.session?.user?.id !== before.session.user?.id) return;
      const usage = usageSchema.safeParse(data);
      if (!usage.success || usage.data.month !== new Date().toISOString().slice(0, 7)) return;
      // What this device asked for meanwhile may not be in the answer yet.
      noteAccountUsage(usage.data.characters + Math.max(0, monthlyUsage() - started));
    } catch {
      // The device's own estimate stays.
    } finally {
      deadline.dispose();
      pending = undefined;
    }
  })();
  return pending;
}
/** The check running now, if any, so the first preparation can take it into account. */
export const usageCheck = () => pending;
