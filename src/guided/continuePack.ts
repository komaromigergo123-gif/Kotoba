import { db } from '../db/database';
import { defaultSettings } from '../domain/models';
import { startSession } from '../practice/engine';
import { finalExamConfig, packPracticeConfig, preparationConfig } from '../progression/policy';
import { sessionHref } from './activity';
import { orderedMembers } from './policy';
import { packProgression } from './progression';
import { startLearning, syncLearning } from './service';

export function continuePack(packId: string) {
  return db.transaction('rw', db.tables, async () => {
    const [pack, words, saved, sessions, attempts, examples, settings] = await Promise.all([
      db.packs.get(packId),
      db.words.where('packIds').equals(packId).toArray(),
      db.packLearning.get(packId),
      db.sessions.toArray(),
      db.attempts.toArray(),
      db.examples.toArray(),
      db.settings.get('user'),
    ]);
    if (!pack) throw new Error('This pack no longer exists.');
    const members = orderedMembers(words, packId, pack.wordOrder);
    const stage = packProgression(packId, members, saved, sessions, attempts, examples);
    if (stage.active) return sessionHref(stage.active);
    if (stage.next === 'introduce' || stage.next === 'finish-intro') {
      await startLearning(packId, stage.next === 'introduce');
      return `/packs/${packId}/learn`;
    }
    if (stage.next === 'empty') return `/packs/${packId}/overview`;
    const base = (settings ?? defaultSettings).config;
    if (stage.next === 'exam')
      return sessionHref(
        await startSession(finalExamConfig(base, packId, members), false, {
          packId,
          contents: stage.exams.contents,
        }),
      );
    const scope =
      stage.next === 'group-practice'
        ? {
            allowed: stage.practiceWords,
            newest: new Set(stage.group?.wordIds),
            examples: stage.availableExamples,
          }
        : undefined;
    const config =
      stage.next === 'learned'
        ? packPracticeConfig(base, packId, false)
        : preparationConfig(base, packId, members, attempts, examples, scope);
    if (scope) await syncLearning(packId);
    return sessionHref(
      await startSession({
        ...config,
        introducedOnly: true,
        preparationGroupId: scope ? stage.group?.id : undefined,
      }),
    );
  });
}
