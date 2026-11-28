import { db } from '../db/database';
import { audioEligibility, audioIsAssistance, type AudioKind } from './policy';
import { readingKey } from '../practice/readings';

// Called only by the utterance's onstart event. Persist across interrupted sessions.
export async function recordAudioAssistance(
  sessionId: string,
  questionId: string,
  targetId: string,
  kind: AudioKind,
) {
  await db.transaction('rw', db.sessions, async () => {
    const s = await db.sessions.get(sessionId);
    const q = s?.questions[s.index];
    if (
      !s ||
      !q ||
      q.id !== questionId ||
      !q.targets.some((w) => w.id === targetId) ||
      !audioEligibility(s, q, targetId, kind) ||
      !audioIsAssistance(s, q, targetId)
    )
      return;
    await db.sessions.update(s.id, {
      audioAssistedKeys: [...new Set([...(s.audioAssistedKeys ?? []), readingKey(q.id, targetId)])],
    });
  });
}
