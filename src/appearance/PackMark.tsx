import type { Word } from '../domain/models';
import { packMark } from './homeContent';

/** A pack's cover in the designs that have one: its first word, for the eye only. */
export function PackMark({ members }: { members: readonly Word[] }) {
  return (
    <span className="pack-cover" lang="ja" aria-hidden="true">
      {packMark(members)}
    </span>
  );
}
