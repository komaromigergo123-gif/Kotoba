import type { Backup } from '../backup/snapshot';
import {
  type Attempt,
  type Example,
  type Pack,
  type Session,
  type Settings,
  type Word,
} from '../domain/models';
import { familiarityLabels } from '../domain/labels';
import { WORD_ANSWERS_ID, wordAnswers, wordAnswersDetail } from '../domain/meanings';
import { retainGroupUnlocks, type LearningGroup, type PackLearning } from '../guided/models';
import { CREDIT_PREFIX } from '../progression/credit';
import { DISMISSAL_PREFIX } from '../progression/dismissals';
import { generationOf } from '../study/generation';
import { mergeStudyTime } from '../study/ledger';
import { EXCLUSION_PREFIX } from '../vocabulary/exclusionRows';
import { canonical, portableTables, rowId } from './snapshot';

/**
 * Three-way merge of two libraries that both changed since the acknowledged revision (v0.17.0,
 * issue #22 decisions 39 and 41). Pure: nothing is read or written here.
 *
 * Rows are matched by their stable ID and compared with `base`, so an answer that both sides hold
 * counts once and a row deleted on one side is never recreated from the other. A change made on
 * one side only is taken. When both sides changed one record, unrelated fields are combined and
 * the same field changed differently is returned as a conflict with both values; `choices` then
 * names the side to keep. Whatever is not demonstrably compatible is a conflict, and a pair of
 * libraries this module does not understand is `unsupported`: the caller keeps both whole.
 */
export type Side = 'local' | 'remote';
export type Choices = Readonly<Record<string, Side>>;
export interface MergeConflict {
  /** Stable for the same three libraries, so a reviewed choice cannot apply to anything else. */
  id: string;
  kind: 'field' | 'deleted' | 'session' | 'journey' | 'active';
  /** What the conflict is about: a word, sentence, pack, session or preference. */
  subject: string;
  field: string;
  local: string;
  remote: string;
}
export type MergeResult =
  | { status: 'merged'; merged: Backup }
  | { status: 'conflicts'; conflicts: MergeConflict[] }
  | { status: 'unsupported'; reason: string };

class Unsupported extends Error {}
type Row = Record<string, unknown>;
const same = (a: unknown, b: unknown) => a === b || canonicalOf(a) === canonicalOf(b);
const canonicalOf = (value: unknown) => (value === undefined ? undefined : canonical(value));
const max = (a?: string, b?: string) => ((a ?? '') > (b ?? '') ? a : b);
const min = (a?: string, b?: string) => (!a ? b : !b ? a : a < b ? a : b);
const later = (time: string) => new Date(Date.parse(time) + 1).toISOString();

/** Additions and removals of both sides; the order follows `local`, then the other's additions. */
export function mergeSet(
  base: readonly string[],
  local: readonly string[],
  remote: readonly string[],
) {
  const before = new Set(base);
  const theirs = new Set(remote);
  const mine = new Set(local);
  return [
    ...local.filter((value) => theirs.has(value) || !before.has(value)),
    ...remote.filter((value) => !mine.has(value) && !before.has(value)),
  ];
}
/** An ordered ID list: one side's order, both sides' additions and removals, or undefined. */
export function mergeOrder(
  base: readonly string[],
  local: readonly string[],
  remote: readonly string[],
) {
  const members = new Set(mergeSet(base, local, remote));
  const shared = base.filter((id) => members.has(id));
  const order = (list: readonly string[]) => list.filter((id) => shared.includes(id));
  const localMoved = !same(order(local), shared);
  const remoteMoved = !same(order(remote), shared);
  if (localMoved && remoteMoved && !same(order(local), order(remote))) return undefined;
  const [first, second] = remoteMoved ? [remote, local] : [local, remote];
  return [...new Set([...first, ...second])].filter((id) => members.has(id));
}

type Unit = {
  name: string;
  label: string;
  fields: readonly string[];
  show?: (row: Row) => string;
  /** Combines both changes, or returns undefined when they really collide. */
  combine?: (base: Row, local: Row, remote: Row) => Row | undefined;
};
const text = (value: unknown): string =>
  value === undefined || value === '' || (Array.isArray(value) && !value.length)
    ? 'None'
    : Array.isArray(value)
      ? value.map(text).join(' · ')
      : typeof value === 'boolean'
        ? value
          ? 'On'
          : 'Off'
        : typeof value === 'object'
          ? Object.entries(value as Row)
              .map(([key, entry]) => `${key}: ${text(entry)}`)
              .join(', ')
          : String(value);
const list = (value: unknown) => (Array.isArray(value) ? (value as string[]) : []);
const setUnit = (name: string, label: string): Unit => ({
  name,
  label,
  fields: [name],
  combine: (b, l, r) => ({ [name]: mergeSet(list(b[name]), list(l[name]), list(r[name])) }),
});
const latest = (name: string): Unit => ({
  name,
  label: name,
  fields: [name],
  combine: (_b, l, r) => ({ [name]: max(l[name] as string, r[name] as string) }),
});
const earliest = (name: string): Unit => ({
  name,
  label: name,
  fields: [name],
  combine: (_b, l, r) => ({ [name]: min(l[name] as string, r[name] as string) }),
});
const objectUnit = (name: string, label: string): Unit => ({
  name,
  label,
  fields: [name],
  combine: (b, l, r) => {
    const [bo, lo, ro] = [b[name], l[name], r[name]].map((v) => (v ?? {}) as Row);
    const merged: Row = {};
    for (const key of new Set([...Object.keys(lo), ...Object.keys(ro)])) {
      if (same(lo[key], ro[key]) || same(ro[key], bo[key])) merged[key] = lo[key];
      else if (same(lo[key], bo[key])) merged[key] = ro[key];
      else return undefined;
      if (merged[key] === undefined) delete merged[key];
    }
    return { [name]: merged };
  },
});

const wordUnits: Unit[] = [
  { name: 'japanese', label: 'Japanese', fields: ['japanese'] },
  { name: 'reading', label: 'Reading', fields: ['reading'] },
  setUnit('readings', 'Alternate readings'),
  setUnit('acceptedJapanese', 'Other spellings'),
  setUnit('tags', 'Tags'),
  setUnit('packIds', 'Packs'),
  {
    name: 'english',
    label: 'English meanings and accepted answers',
    fields: ['meanings', 'meaningDetails'],
    show: (row) => {
      const word = row as unknown as Word;
      const answers = [...new Set((word.meaningDetails ?? []).flatMap((d) => d.acceptedAnswers))];
      const hints = (word.meaningDetails ?? []).flatMap((d) => d.promptHint ?? []);
      return `${word.meanings.join(' · ')}${hints.length ? ` (hints: ${hints.join('; ')})` : ''}${answers.length ? ` (also accepts ${answers.join(', ')})` : ''}`;
    },
    // Answers accepted on both devices are unrelated additions while the meanings themselves
    // changed on one side at most.
    combine: (b, l, r) => {
      const [bw, lw, rw] = [b, l, r] as unknown as [Word, Word, Word];
      const senses = (word: Word) => ({
        meanings: word.meanings,
        details: (word.meaningDetails ?? []).filter((d) => d.id !== WORD_ANSWERS_ID),
      });
      const [bs, ls, rs] = [senses(bw), senses(lw), senses(rw)];
      const chosen = same(ls, rs) || same(rs, bs) ? ls : same(ls, bs) ? rs : undefined;
      if (!chosen) return undefined;
      const answers = mergeSet(wordAnswers(bw), wordAnswers(lw), wordAnswers(rw));
      return {
        meanings: chosen.meanings,
        meaningDetails: [...chosen.details, ...wordAnswersDetail(answers)],
      };
    },
  },
  {
    name: 'note',
    label: 'Note',
    fields: ['notes', 'notesHidden'],
    show: (row) => `${text(row.notes)}${row.notesHidden ? ' (hidden in practice)' : ''}`,
  },
  { name: 'source', label: 'Source', fields: ['source'] },
  {
    name: 'familiarity',
    label: 'Familiarity',
    fields: ['familiarity'],
    show: (row) =>
      row.familiarity
        ? familiarityLabels[row.familiarity as keyof typeof familiarityLabels]
        : 'Not rated',
  },
  {
    name: 'difficulty',
    label: 'Difficult mark',
    fields: ['manuallyDifficult', 'difficultyRecovery'],
    show: (row) =>
      row.manuallyDifficult
        ? (row.difficultyRecovery as { enabled?: boolean } | undefined)?.enabled
          ? 'Marked, clears after recovery'
          : 'Marked'
        : 'Not marked',
    // The same mark made on both devices differs only in when it was made.
    combine: (_b, l, r) => {
      const plain = (row: Row) => [
        !!row.manuallyDifficult,
        (row.difficultyRecovery as { enabled?: boolean } | undefined)?.enabled,
      ];
      if (!same(plain(l), plain(r))) return undefined;
      const marked = (row: Row) =>
        (row.difficultyRecovery as { markedAt?: string } | undefined)?.markedAt ?? '';
      const kept = marked(l) >= marked(r) ? l : r;
      return {
        manuallyDifficult: kept.manuallyDifficult,
        difficultyRecovery: kept.difficultyRecovery,
      };
    },
  },
  { name: 'archived', label: 'Archived', fields: ['archived'] },
  earliest('createdAt'),
  latest('updatedAt'),
];
const exampleUnits: Unit[] = [
  {
    name: 'sentence',
    label: 'Sentence, blank and answers',
    // One sentence and its blank are authored together; mixing halves could be invalid.
    fields: [
      'japanese',
      'segments',
      'tiles',
      'meaningId',
      'targetVocabularyId',
      'targetSurface',
      'contextMeanings',
      'distractors',
      'japaneseOnly',
    ],
    show: (row) => {
      const example = row as unknown as Example;
      const answers = example.segments.flatMap((s) => (s.blank ? s.acceptedAnswers : []));
      return `${example.japanese}${answers.length ? ` (accepts ${answers.join(', ')})` : ''}${example.distractors?.length ? ` (choices ${example.distractors.join(', ')})` : ''}`;
    },
  },
  { name: 'translation', label: 'English translation', fields: ['translation'] },
  {
    name: 'note',
    label: 'Sentence note',
    fields: ['explanation', 'explanationHidden'],
    show: (row) =>
      `${text(row.explanation)}${row.explanationHidden ? ' (hidden in practice)' : ''}`,
  },
  setUnit('vocabularyIds', 'Words'),
];
const packUnits: Unit[] = [
  { name: 'name', label: 'Pack name', fields: ['name'] },
  { name: 'description', label: 'Description', fields: ['description'] },
  { name: 'folderId', label: 'Folder', fields: ['folderId'] },
  latest('lastLearningAt'),
  {
    name: 'wordOrder',
    label: 'Word order',
    fields: ['wordOrder'],
    show: (row) => `${list(row.wordOrder).length} words in their own order`,
    combine: (b, l, r) => {
      const order = mergeOrder(list(b.wordOrder), list(l.wordOrder), list(r.wordOrder));
      return order && { wordOrder: order };
    },
  },
];
const settingsUnits: Unit[] = [
  { name: 'familiarityPolicy', label: familiarityLabels.familiar, fields: ['familiarityPolicy'] },
  { name: 'dailyGoal', label: 'Daily goal', fields: ['dailyGoal'], show: (row) => goal(row) },
  setUnit('vocabularyTags', 'Tags'),
  {
    ...objectUnit('config', 'Quick practice preferences'),
    show: (row) => {
      const config = row.config as Settings['config'];
      return `${config.unlimited ? 'Unlimited' : `${config.count} questions`}, ${config.exercises.length} exercises, ${config.objective ?? 'balanced'}, ${config.packIds.length || 'all'} packs`;
    },
  },
  objectUnit('pronunciation', 'Audio preferences'),
  objectUnit('kanaInput', 'Japanese input'),
  { name: 'readingDisplay', label: 'Word readings', fields: ['readingDisplay'] },
  { name: 'animations', label: 'Subtle animations', fields: ['animations'] },
  // The pack a word was last added to is a convenience of this device, not a decision.
  {
    name: 'lastCapturePackId',
    label: 'Last pack',
    fields: ['lastCapturePackId'],
    combine: (_b, l) => ({ lastCapturePackId: l.lastCapturePackId }),
  },
];
function goal(row: Row) {
  const value = row.dailyGoal as Settings['dailyGoal'];
  return !value ? '20 minutes' : value.enabled ? `${value.minutes} minutes` : 'Off';
}
const preferenceLabels: Record<string, string> = {
  groupSize: 'Words per group',
  objective: 'Learning focus',
  retrieval: 'Practice style',
  includePrevious: 'Include previously introduced words',
  questionCount: 'Questions per session',
  learnedQuestionCount: 'Questions per session after the exam',
};

/** Records a disagreement once and returns the chosen side, or undefined while undecided. */
class Decisions {
  readonly conflicts = new Map<string, MergeConflict>();
  constructor(private readonly choices: Choices) {}
  decide(conflict: MergeConflict): Side | undefined {
    const choice = this.choices[conflict.id];
    if (choice !== 'local' && choice !== 'remote') this.conflicts.set(conflict.id, conflict);
    return choice;
  }
  chosen(id: string) {
    return this.choices[id];
  }
}

function mergeFields(
  id: string,
  subject: string,
  units: readonly Unit[],
  b: Row,
  l: Row,
  r: Row,
  decisions: Decisions,
) {
  const covered = new Set(units.flatMap((unit) => unit.fields));
  // A field this version does not know is still compared, never dropped or chosen silently.
  const others = [...new Set([...Object.keys(l), ...Object.keys(r)])]
    .filter((key) => key !== 'id' && !covered.has(key))
    .map((key): Unit => ({ name: key, label: key, fields: [key] }));
  const merged: Row = { ...l };
  let mine = false;
  let theirs = false;
  const put = (values: Row, fields: readonly string[]) => {
    for (const field of fields)
      if (values[field] === undefined) delete merged[field];
      else merged[field] = values[field];
  };
  for (const unit of [...units, ...others]) {
    const pick = (row: Row) => Object.fromEntries(unit.fields.map((field) => [field, row[field]]));
    const [bv, lv, rv] = [pick(b), pick(l), pick(r)];
    const stamp = unit.name === 'updatedAt';
    if (same(lv, rv)) continue;
    if (same(rv, bv)) {
      mine ||= !stamp;
      continue;
    }
    if (same(lv, bv)) {
      put(r, unit.fields);
      theirs ||= !stamp;
      continue;
    }
    if (!stamp) mine = theirs = true;
    const combined = unit.combine?.(b, l, r);
    if (combined) {
      put(combined, unit.fields);
      continue;
    }
    const show = unit.show ?? ((row: Row) => text(row[unit.fields[0]]));
    const choice = decisions.decide({
      id: `${id}:${unit.name}`,
      kind: 'field',
      subject,
      field: unit.label,
      local: show(l),
      remote: show(r),
    });
    if (choice === 'remote') put(r, unit.fields);
  }
  // A combination is newer than either version, so an editor opened on one of them is refused.
  if (mine && theirs && typeof merged.updatedAt === 'string')
    merged.updatedAt = later(merged.updatedAt);
  return merged;
}

type Library = Backup;
const byId = <T>(rows: readonly T[] | undefined) =>
  new Map((rows ?? []).map((row) => [rowId(row), row]));
const wordName = (word?: Pick<Word, 'japanese' | 'reading'>) =>
  !word
    ? 'Word'
    : word.japanese === word.reading
      ? word.japanese
      : `${word.japanese} (${word.reading})`;

/** Rows changed on one side only are taken; `both` decides the rest. */
function mergeRows<T>(
  base: readonly T[] | undefined,
  local: readonly T[] | undefined,
  remote: readonly T[] | undefined,
  both: (b: T | undefined, l: T | undefined, r: T | undefined, id: string) => T | undefined,
) {
  const [bm, lm, rm] = [byId(base), byId(local), byId(remote)];
  const merged: T[] = [];
  for (const id of new Set([...lm.keys(), ...rm.keys()])) {
    const [b, l, r] = [bm.get(id), lm.get(id), rm.get(id)];
    // Each version is serialized once: libraries hold tens of thousands of rows.
    const [cl, cr] = [canonicalOf(l), canonicalOf(r)];
    const cb = cl === cr ? undefined : canonicalOf(b);
    const row = cl === cr || cr === cb ? l : cl === cb ? r : both(b, l, r, id);
    if (row !== undefined) merged.push(row);
  }
  return merged;
}

const wordContent = ({
  packIds: _packs,
  familiarity: _familiarity,
  manuallyDifficult: _manual,
  difficultyRecovery: _recovery,
  updatedAt: _updated,
  archived: _archived,
  ...rest
}: Word) => rest;
const packContent = ({ name, description }: Pack) => ({ name, description });

/** Restores `id`, its sentences and its records on the side that deleted it. */
function undeleteWord(base: Library, side: Library, id: string): Library {
  const word = base.words.find((w) => w.id === id)!;
  const packs = new Set(side.packs.map((p) => p.id));
  const kept = byId(side.examples);
  const words = new Set([...side.words.map((w) => w.id), id]);
  const examples = side.examples.map((example) => {
    const before = base.examples.find((e) => e.id === example.id);
    return before?.vocabularyIds.includes(id) && !example.vocabularyIds.includes(id)
      ? { ...example, vocabularyIds: before.vocabularyIds.filter((v) => words.has(v)) }
      : example;
  });
  for (const example of base.examples)
    if (!kept.has(example.id) && example.vocabularyIds.includes(id))
      examples.push({
        ...example,
        vocabularyIds: example.vocabularyIds.filter((v) => words.has(v)),
      });
  const names = new Set(side.metadata.map((row) => row.key));
  return {
    ...side,
    words: [...side.words, { ...word, packIds: word.packIds.filter((p) => packs.has(p)) }],
    examples,
    metadata: [
      ...side.metadata,
      ...base.metadata.filter((row) => !names.has(row.key) && pairOf(row.key)?.includes(id)),
    ],
    packLearning: side.packLearning.map((learning) => ({
      ...learning,
      deletedVocabularyIds: learning.deletedVocabularyIds.filter((v) => v !== id),
    })),
  };
}
function undeletePack(base: Library, side: Library, id: string): Library {
  const members = new Set(base.words.filter((w) => w.packIds.includes(id)).map((w) => w.id));
  const names = new Set(side.metadata.map((row) => row.key));
  return {
    ...side,
    packs: [...side.packs, base.packs.find((p) => p.id === id)!],
    words: side.words.map((word) =>
      members.has(word.id) && !word.packIds.includes(id)
        ? { ...word, packIds: [...word.packIds, id] }
        : word,
    ),
    metadata: [
      ...side.metadata,
      ...base.metadata.filter(
        (row) => !names.has(row.key) && pairOf(row.key, EXCLUSION_PREFIX)?.[0] === id,
      ),
    ],
    packLearning: side.packLearning.map((learning) =>
      learning.packId === id ? { ...learning, packDeleted: false } : learning,
    ),
  };
}
function pairOf(key: string, only?: string) {
  const prefix = (only ? [only] : [EXCLUSION_PREFIX, CREDIT_PREFIX, DISMISSAL_PREFIX]).find((p) =>
    key.startsWith(p),
  );
  if (!prefix) return undefined;
  try {
    const parsed: unknown = JSON.parse(key.slice(prefix.length));
    return Array.isArray(parsed) && parsed.every((part) => typeof part === 'string')
      ? (parsed as string[])
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Deletion against an edit is a decision about the whole record. Deciding rewrites one side as if
 * it had agreed, so the ordinary merge below handles every dependent row consistently.
 */
function settleDeletions(base: Library, sides: Record<Side, Library>, decisions: Decisions) {
  const settle = (deleting: Side) => {
    const editing: Side = deleting === 'local' ? 'remote' : 'local';
    const gone = byId(sides[deleting].words);
    const edited = byId(sides[editing].words);
    const sentences = byId(base.examples);
    for (const word of base.words) {
      const current = edited.get(word.id);
      if (gone.has(word.id) || !current) continue;
      const newSentences = sides[editing].examples.filter(
        (e) => e.vocabularyIds.includes(word.id) && !same(e, sentences.get(e.id)),
      );
      if (same(wordContent(current), wordContent(word)) && !newSentences.length) continue;
      const kept = `${wordName(current)}: ${current.meanings.join(' · ')}${newSentences.length ? `, ${newSentences.length} edited ${newSentences.length === 1 ? 'sentence' : 'sentences'}` : ''}`;
      const choice = decisions.decide({
        id: `word:${word.id}:deleted`,
        kind: 'deleted',
        subject: wordName(word),
        field: 'Deleted on one device, edited on the other',
        local: deleting === 'local' ? 'Deleted' : kept,
        remote: deleting === 'remote' ? 'Deleted' : kept,
      });
      if (choice === deleting)
        sides[editing] = {
          ...sides[editing],
          words: sides[editing].words.filter((w) => w.id !== word.id),
        };
      else sides[deleting] = undeleteWord(base, sides[deleting], word.id);
    }
    const packs = byId(sides[deleting].packs);
    const others = byId(sides[editing].packs);
    for (const pack of base.packs) {
      const current = others.get(pack.id);
      if (packs.has(pack.id) || !current || same(packContent(current), packContent(pack))) continue;
      const choice = decisions.decide({
        id: `pack:${pack.id}:deleted`,
        kind: 'deleted',
        subject: pack.name,
        field: 'Pack deleted on one device, edited on the other',
        local: deleting === 'local' ? 'Deleted' : current.name,
        remote: deleting === 'remote' ? 'Deleted' : current.name,
      });
      if (choice === deleting)
        sides[editing] = {
          ...sides[editing],
          packs: sides[editing].packs.filter((p) => p.id !== pack.id),
        };
      else sides[deleting] = undeletePack(base, sides[deleting], pack.id);
    }
  };
  settle('local');
  settle('remote');
}

const lifecycle = [
  'difficultyChanges',
  'difficultAtEnd',
  'status',
  'endedAt',
  'revision',
  'deletedVocabularyIds',
] as const;
const authored = ['questions', 'planned', 'config'] as const;
const without = (row: Session, fields: readonly string[]) =>
  Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key)));

const sessionName = (session: Session, packs: ReadonlyMap<string, Pack>) => {
  const packId =
    session.guided?.packId ?? session.officialExam?.packId ?? session.config.packIds[0];
  const kind = session.officialExam
    ? 'Final exam'
    : session.config.mode === 'exam' || session.config.mode === 'assessment'
      ? 'Exam'
      : session.guided
        ? 'Group practice'
        : 'Practice';
  const pack = packId && packs.get(packId)?.name;
  return pack ? `${kind} · ${pack}` : kind;
};
const protectedSession = (session: Session) =>
  !!session.officialExam || !!(session.config.mode && session.config.mode !== 'practice');
/** Ends a session exactly as Finish does for its answers; without answers it is abandoned. */
function ended(session: Session, attempts: ReadonlyMap<string, Attempt[]>): Session {
  const own = attempts.get(session.id) ?? [];
  const last = own.reduce(
    (time, a) => (a.timestamp > time ? a.timestamp : time),
    session.startedAt,
  );
  return {
    ...session,
    status: own.length && !session.guided && !session.exam ? 'completed' : 'abandoned',
    endedAt: last,
    revision: (session.revision ?? 0) + 1,
  };
}

function mergeSession(
  b: Session,
  l: Session,
  r: Session,
  answered: (side: Side) => boolean,
): Session | undefined {
  const progressed = (side: Side, row: Session) =>
    answered(side) ||
    !same(without(row, [...lifecycle, ...authored]), without(b, [...lifecycle, ...authored]));
  const [mine, theirs] = [progressed('local', l), progressed('remote', r)];
  if (mine && theirs) return undefined;
  // The side that answered keeps its plan, position and feedback. The other side may only have
  // ended the session or refreshed unanswered questions after an edit; the caller refreshes the
  // pending questions again from the combined words (`needsRefresh`).
  const [lead, other] = theirs ? [r, l] : [l, r];
  const leadEnded = lead.status !== 'active';
  const endedAt = leadEnded ? lead.endedAt : other.endedAt;
  const deleted = mergeSet([], lead.deletedVocabularyIds ?? [], other.deletedVocabularyIds ?? []);
  const merged: Session = {
    ...lead,
    status: leadEnded ? lead.status : other.status,
    revision: Math.max(lead.revision ?? 0, other.revision ?? 0) + 1,
  };
  if (endedAt) merged.endedAt = endedAt;
  else delete merged.endedAt;
  if (deleted.length) merged.deletedVocabularyIds = deleted;
  return merged;
}

/** Whether pending questions of open sessions may show words or sentences as they were before. */
export function needsRefresh(merged: Backup, sides: readonly Backup[]) {
  if (!merged.sessions.some((s) => s.status === 'active')) return false;
  const material = (b: Backup) =>
    canonical([
      [...b.words]
        .sort((x, y) => (x.id < y.id ? -1 : 1))
        .map((w) => [wordContent(w), [...w.packIds].sort(), w.archived]),
      [...b.examples].sort((x, y) => (x.id < y.id ? -1 : 1)),
    ]);
  const expected = material(merged);
  return sides.some((side) => material(side) !== expected);
}

const groupState = (g: LearningGroup) => ({
  phase: g.phase,
  sessionIds: g.sessionIds,
  checkSkipped: g.checkSkipped,
  finishedEarly: g.finishedEarly,
  deferred: g.deferred,
  resumeSessionId: g.resumeSessionId,
  wordIds: g.wordIds,
});
/** Undefined when both devices advanced the same group, or started groups, in different ways. */
function mergeGroups(
  b: PackLearning | undefined,
  l: PackLearning,
  r: PackLearning,
  familiarityChoice: (wordId: string) => Side | undefined,
): LearningGroup[] | undefined {
  const before = byId(b?.groups);
  const theirs = byId(r.groups);
  const mine = byId(l.groups);
  const added = (rows: LearningGroup[], other: Map<string, LearningGroup>) =>
    rows.filter((g) => !before.has(g.id) && !other.has(g.id));
  const [newMine, newTheirs] = [added(l.groups, theirs), added(r.groups, mine)];
  if (newMine.length && newTheirs.length) return undefined;
  // Groups are never deleted by the application; a missing one means an undone or replaced plan.
  if ([...before.keys()].some((id) => !mine.has(id) || !theirs.has(id))) return undefined;
  const merged: LearningGroup[] = [];
  for (const group of l.groups) {
    const other = theirs.get(group.id);
    if (!other) {
      merged.push(group);
      continue;
    }
    const original = before.get(group.id);
    const [bs, ls, rs] = [original && groupState(original), groupState(group), groupState(other)];
    const lead =
      same(ls, rs) || (original && same(rs, bs)) ? group : original && same(ls, bs) ? other : null;
    if (!lead) return undefined;
    const introduced: LearningGroup['introduced'] = {};
    for (const id of new Set([
      ...Object.keys(group.introduced),
      ...Object.keys(other.introduced),
    ])) {
      const [bi, li, ri] = [original?.introduced[id], group.introduced[id], other.introduced[id]];
      const value =
        same(li, ri) || same(ri, bi)
          ? li
          : same(li, bi)
            ? ri
            : familiarityChoice(id) === 'remote'
              ? ri
              : (li ?? ri);
      if (value) introduced[id] = value;
    }
    const next: LearningGroup = { ...lead, introduced };
    if (next.revealedWordId && introduced[next.revealedWordId]) delete next.revealedWordId;
    if (group.nextGroupUnlocked || other.nextGroupUnlocked) next.nextGroupUnlocked = true;
    merged.push(next);
  }
  return [...merged, ...newTheirs];
}

/** What a side's pack journey looks like, for the learner's decision. */
function journeyText(learning: PackLearning, attempts: ReadonlyMap<string, Attempt[]>) {
  const group = learning.groups.at(-1);
  if (!group) return 'Not started';
  const introduced = Object.keys(group.introduced).length;
  const answers = learning.groups
    .flatMap((g) => g.sessionIds)
    .reduce((n, id) => n + (attempts.get(id)?.length ?? 0), 0);
  return `Group ${learning.groups.length}: ${introduced} of ${group.wordIds.length} words introduced, ${answers} answers`;
}
const groupedAttempts = (attempts: readonly Attempt[]) => {
  const groups = new Map<string, Attempt[]>();
  for (const attempt of attempts) {
    const rows = groups.get(attempt.sessionId);
    if (rows) rows.push(attempt);
    else groups.set(attempt.sessionId, [attempt]);
  }
  return groups;
};

/** References to rows that no longer exist are settled exactly as deleting them settles them. */
function repair(b: Library, endedAt: string): Library {
  const words = new Set(b.words.map((w) => w.id));
  const packs = new Set(b.packs.map((p) => p.id));
  const folders = new Set((b.folders ?? []).map((f) => f.id));
  const examples = b.examples.flatMap((example): Example[] => {
    if (example.targetVocabularyId && !words.has(example.targetVocabularyId)) return [];
    const vocabularyIds = example.vocabularyIds.filter((id) => words.has(id));
    if (vocabularyIds.length === example.vocabularyIds.length) return [example];
    return vocabularyIds.length ? [{ ...example, vocabularyIds }] : [];
  });
  const packLearning = b.packLearning.map((learning) => {
    const missing = learning.groups.flatMap((g) => g.wordIds).filter((id) => !words.has(id));
    const deleted = [...new Set([...learning.deletedVocabularyIds, ...missing])];
    const packDeleted = learning.packDeleted || !packs.has(learning.packId);
    return deleted.length === learning.deletedVocabularyIds.length &&
      packDeleted === learning.packDeleted
      ? learning
      : { ...learning, deletedVocabularyIds: deleted, packDeleted };
  });
  const journeys = new Map(packLearning.map((p) => [p.packId, p]));
  const sessions = b.sessions.map((session): Session => {
    const references = session.questions.flatMap((q) => [
      ...q.targets.map((w) => w.id),
      ...q.choices.map((c) => c.id),
      ...(q.example?.vocabularyIds ?? []),
    ]);
    const missing = [
      ...session.questions.flatMap((q) => [
        ...q.targets.map((w) => w.id),
        ...(q.example?.vocabularyIds ?? []),
      ]),
    ].filter((id) => !words.has(id));
    const wanted = new Set([...(session.deletedVocabularyIds ?? []), ...missing]);
    const known = new Set(references);
    const deleted = [...wanted].filter((id) => known.has(id));
    const packId =
      session.guided?.packId ??
      session.officialExam?.packId ??
      (session.config.packActivity || session.config.preparation
        ? session.config.packIds[0]
        : undefined);
    const group =
      session.guided &&
      journeys
        .get(session.guided.packId)
        ?.groups.find((g) => g.id === session.guided!.groupId && g.sessionIds.includes(session.id));
    const orphaned =
      session.status === 'active' &&
      (missing.length > 0 ||
        !!session.config.wordIds?.some((id) => !words.has(id)) ||
        (!!packId && !packs.has(packId)) ||
        (!!session.guided && !group));
    if (same(deleted, session.deletedVocabularyIds ?? []) && !orphaned) return session;
    return {
      ...session,
      ...(deleted.length ? { deletedVocabularyIds: deleted } : { deletedVocabularyIds: undefined }),
      ...(orphaned
        ? { status: 'abandoned' as const, endedAt, revision: (session.revision ?? 0) + 1 }
        : {}),
    };
  });
  return {
    ...b,
    words: b.words.map((word) =>
      word.packIds.every((id) => packs.has(id))
        ? word
        : { ...word, packIds: word.packIds.filter((id) => packs.has(id)) },
    ),
    packs: b.packs.map((pack) => {
      if (!pack.folderId || folders.has(pack.folderId)) return pack;
      const { folderId: _folder, ...unfiled } = pack;
      return unfiled;
    }),
    examples,
    packLearning,
    sessions,
    metadata: b.metadata.filter((row) => {
      const exclusion = pairOf(row.key, EXCLUSION_PREFIX);
      if (exclusion) return packs.has(exclusion[0]) && words.has(exclusion[1]);
      const owned = pairOf(row.key, CREDIT_PREFIX) ?? pairOf(row.key, DISMISSAL_PREFIX);
      return !owned || words.has(owned[0]);
    }),
  };
}

/** One ordinary session and one group session per pack stay open; the others end with their answers. */
function settleActive(
  merged: Library,
  sides: Record<Side, Library>,
  attempts: ReadonlyMap<string, Attempt[]>,
  decisions: Decisions,
) {
  const active = merged.sessions.filter((s) => s.status === 'active' && !s.guided);
  if (active.length < 2) return merged.sessions;
  const packs = byId(merged.packs);
  const from = (session: Session): Side =>
    sides.local.sessions.some((s) => s.id === session.id && s.status === 'active')
      ? 'local'
      : 'remote';
  const activity = (session: Session) =>
    (attempts.get(session.id) ?? []).reduce(
      (time, a) => (a.timestamp > time ? a.timestamp : time),
      session.startedAt,
    );
  let keep = [...active].sort(
    (a, b) => activity(b).localeCompare(activity(a)) || a.id.localeCompare(b.id),
  )[0];
  if (active.some(protectedSession)) {
    // Ending an exam would leave its saved responses unscored: that is the learner's decision.
    const mine = active.find((s) => from(s) === 'local') ?? active[0];
    const theirs = active.find((s) => s.id !== mine.id)!;
    const show = (s: Session) =>
      `${sessionName(s, packs)}, ${s.exam ? Object.keys(s.exam.responses).length : (attempts.get(s.id)?.length ?? 0)} answers`;
    const choice = decisions.decide({
      id: `active:${mine.id}:${theirs.id}`,
      kind: 'active',
      subject: 'Unfinished activity',
      field: 'Only one can stay open. The other ends; an exam that ends this way is not scored',
      local: show(mine),
      remote: show(theirs),
    });
    keep = choice === 'remote' ? theirs : mine;
  }
  return merged.sessions.map((session) =>
    session.status === 'active' && !session.guided && session.id !== keep.id
      ? ended(session, attempts)
      : session,
  );
}

function merge(base: Library, l: Library, r: Library, choices: Choices): MergeResult {
  const decisions = new Decisions(choices);
  const sides: Record<Side, Library> = { local: l, remote: r };
  settleDeletions(base, sides, decisions);
  const { local, remote } = sides;
  const field =
    <T>(table: string, units: readonly Unit[], name: (row: T) => string) =>
    (b: T | undefined, lr: T | undefined, rr: T | undefined, id: string): T | undefined => {
      // Deleted here, changed there: decided above for words and packs. Elsewhere a deletion
      // stands, because the change was incidental or belongs to a deleted record.
      if (!lr || !rr) return b ? undefined : (lr ?? rr);
      return mergeFields(
        `${table}:${id}`,
        name(lr),
        units,
        (b ?? {}) as Row,
        lr as Row,
        rr as Row,
        decisions,
      ) as T;
    };
  const words = mergeRows(
    base.words,
    local.words,
    remote.words,
    field<Word>('word', wordUnits, wordName),
  );
  const packs = mergeRows(
    base.packs,
    local.packs,
    remote.packs,
    field<Pack>('pack', packUnits, (p) => p.name),
  );
  const folders = mergeRows(base.folders ?? [], local.folders, remote.folders, (b, lr, rr, id) => {
    if (b && (!lr || !rr)) {
      const choice = decisions.decide({
        id: `folder:${id}:deleted`,
        kind: 'deleted',
        subject: b.name,
        field: 'Folder deleted on one device, renamed on the other',
        local: lr?.name ?? 'Deleted',
        remote: rr?.name ?? 'Deleted',
      });
      return choice === 'remote' ? rr : lr;
    }
    return field<Backup['folders'][number]>(
      'folder',
      [{ name: 'name', label: 'Folder name', fields: ['name'] }],
      (f) => f.name,
    )(b, lr, rr, id);
  });
  const survivors = new Set(words.map((w) => w.id));
  const examples = mergeRows(base.examples, local.examples, remote.examples, (b, lr, rr, id) => {
    if (b && (!lr || !rr)) {
      const edited = (lr ?? rr)!;
      // Its word is gone, or only the word list changed: the deletion stands.
      const { vocabularyIds: _now, ...now } = edited;
      const { vocabularyIds: _before, ...before } = b;
      if (!edited.vocabularyIds.some((v) => survivors.has(v)) || same(now, before))
        return undefined;
      const choice = decisions.decide({
        id: `example:${id}:deleted`,
        kind: 'deleted',
        subject: b.japanese,
        field: 'Sentence deleted on one device, edited on the other',
        local: lr ? `${lr.japanese} · ${lr.translation}` : 'Deleted',
        remote: rr ? `${rr.japanese} · ${rr.translation}` : 'Deleted',
      });
      return choice === 'remote' ? rr : lr;
    }
    return field<Example>('example', exampleUnits, (e) => e.japanese)(b, lr, rr, id);
  });
  const settings = mergeRows(
    base.settings,
    local.settings,
    remote.settings,
    field<Settings>('settings', settingsUnits, () => 'Preferences'),
  );
  const metadata = mergeRows(base.metadata, local.metadata, remote.metadata, (b, lr, rr) => {
    const key = (lr ?? rr)!.key;
    // A reason dismissed on both devices is set aside as of the later time (D49).
    if (lr && rr && pairOf(key, DISMISSAL_PREFIX)) return lr.value > rr.value ? lr : rr;
    // These rows are markers whose value is the time they were made; the earliest one stands.
    if (lr && rr && (key === 'created' || pairOf(key))) return lr.value < rr.value ? lr : rr;
    if (key.startsWith('pack-import:')) return lr ?? rr;
    if (b && pairOf(key)) return undefined;
    throw new Unsupported('A stored marker differs between the two versions.');
  });

  // Sessions, their answers and their corrections move together.
  const [ba, la, ra] = [base, local, remote].map((side) => groupedAttempts(side.attempts));
  const ids = (rows?: Attempt[]) =>
    (rows ?? []).map((a) => [a.id, a] as const).sort(([a], [b]) => (a < b ? -1 : 1));
  const answered = (sessionId: string, side: Side) =>
    !same(ids((side === 'local' ? la : ra).get(sessionId)), ids(ba.get(sessionId)));
  const packNames = byId(packs);
  const exclusive = new Map<string, Side>();
  const sessions = mergeRows(base.sessions, local.sessions, remote.sessions, (b, lr, rr, id) => {
    if (!lr || !rr) {
      // Undo removes a session it created; answers given in it elsewhere are not discarded.
      const kept = (lr ?? rr)!;
      return b && !answered(id, lr ? 'local' : 'remote') ? undefined : kept;
    }
    const row = b && mergeSession(b, lr, rr, (side) => answered(id, side));
    if (row) return row;
    const show = (s: Session, rows?: Attempt[]) =>
      `${rows?.length ?? 0} answers, question ${Math.min(s.index + 1, s.questions.length)} of ${s.questions.length}${s.status === 'active' ? '' : ', finished'}`;
    const choice = decisions.decide({
      id: `session:${id}`,
      kind: 'session',
      subject: sessionName(lr, packNames),
      field: 'The same practice was answered on both devices',
      local: show(lr, la.get(id)),
      remote: show(rr, ra.get(id)),
    });
    exclusive.set(id, choice ?? 'local');
    return choice === 'remote' ? rr : lr;
  });
  const only = <T>(rows: readonly T[], session: (row: T) => string, side: Side) =>
    rows.filter((row) => (exclusive.get(session(row)) ?? side) === side);
  const open = <T>(rows: readonly T[], session: (row: T) => string) =>
    rows.filter((row) => !exclusive.has(session(row)));
  const attemptSession = (a: Attempt) => a.sessionId;
  const attempts = [
    ...mergeRows(
      open(base.attempts, attemptSession),
      open(local.attempts, attemptSession),
      open(remote.attempts, attemptSession),
      (b, lr, rr) => {
        if (b && (!lr || !rr)) return undefined;
        throw new Unsupported('One saved answer differs between the two versions.');
      },
    ),
    ...[...exclusive].flatMap(([id, side]) => (side === 'local' ? la : ra).get(id) ?? []),
  ];
  const correctionSession = (c: Backup['corrections'][number]) => c.attempt.sessionId;
  const corrections = [
    ...new Map(
      [
        ...only(local.corrections, correctionSession, 'local'),
        ...only(remote.corrections, correctionSession, 'remote'),
      ].map((c) => [c.id, c]),
    ).values(),
  ];
  // An undone answer never returns, whichever device still held it.
  const undone = new Set(corrections.map((c) => c.id));
  const sessionIds = new Set(sessions.map((s) => s.id));
  const active = attempts.filter((a) => !undone.has(a.id) && sessionIds.has(a.sessionId));
  const bySession = groupedAttempts(active);

  const packLearning = mergeRows(
    base.packLearning,
    local.packLearning,
    remote.packLearning,
    (b, lr, rr, id) => {
      if (!lr || !rr) return lr ?? rr;
      const subject = packNames.get(id)?.name ?? 'Pack';
      const preferences = mergeFields(
        `pack:${id}:preferences`,
        subject,
        Object.entries(preferenceLabels).map(([name, label]) => ({ name, label, fields: [name] })),
        (b?.preferences ?? {}) as Row,
        lr.preferences as Row,
        rr.preferences as Row,
        decisions,
      ) as PackLearning['preferences'];
      let groups = mergeGroups(b, lr, rr, (wordId) =>
        decisions.chosen(`word:${wordId}:familiarity`),
      );
      if (!groups) {
        const choice = decisions.decide({
          id: `journey:${id}`,
          kind: 'journey',
          subject,
          field: 'Group learning continued on both devices',
          local: journeyText(lr, bySession),
          remote: journeyText(rr, bySession),
        });
        const [kept, other] = choice === 'remote' ? [rr, lr] : [lr, rr];
        groups = retainGroupUnlocks(kept, other).groups;
      }
      const members = new Set(groups.flatMap((g) => g.wordIds));
      return {
        ...lr,
        preferences,
        groups,
        completedCollection: lr.completedCollection || rr.completedCollection,
        packDeleted: lr.packDeleted && rr.packDeleted ? true : !packNames.has(id),
        deletedVocabularyIds: mergeSet([], lr.deletedVocabularyIds, rr.deletedVocabularyIds).filter(
          (wordId) => members.has(wordId),
        ),
      };
    },
  );
  let merged: Library = {
    ...local,
    version: 16,
    exportedAt: '',
    words,
    packs,
    folders,
    examples,
    settings,
    metadata,
    sessions,
    attempts: active,
    corrections,
    packLearning,
    studyTime: mergeStudyTime(local.studyTime ?? [], remote.studyTime ?? []),
    undoCheckpoints: [],
  };
  // A familiarity credit stands only for the rating that was kept.
  const ratings = new Map(
    packLearning.flatMap((p) =>
      p.groups.flatMap((g) =>
        Object.entries(g.introduced).map(
          ([id, v]) => [canonical([id, p.packId]), v.familiarity] as const,
        ),
      ),
    ),
  );
  const [bm, lm, rm] = [byId(base.metadata), byId(local.metadata), byId(remote.metadata)];
  merged.metadata = metadata.filter((row) => {
    const pair = pairOf(row.key, CREDIT_PREFIX);
    if (!pair || bm.has(row.key) || (lm.has(row.key) && rm.has(row.key))) return true;
    const rating = ratings.get(canonical(pair));
    return !rating || rating === 'familiar';
  });
  const now = max(
    ...((['local', 'remote'] as const).map((side) =>
      sides[side].sessions.reduce((time, s) => max(time, s.endedAt ?? s.startedAt)!, ''),
    ) as [string, string]),
  );
  merged = repair(merged, now || new Date(0).toISOString());
  merged.sessions = settleActive(merged, sides, bySession, decisions);
  if (decisions.conflicts.size)
    return { status: 'conflicts', conflicts: [...decisions.conflicts.values()] };
  merged.undoCheckpoints = checkpoints(merged, local, remote);
  for (const name of portableTables)
    if (new Set((merged[name] ?? []).map(rowId)).size !== (merged[name] ?? []).length)
      throw new Unsupported('The two versions could not be combined safely.');
  return { status: 'merged', merged };
}

/**
 * Undo stays available only for an answer whose session, journey and word are exactly as that
 * answer left them; the engine rechecks the content guard before offering it.
 */
function checkpoints(merged: Library, local: Library, remote: Library) {
  const sessions = byId(merged.sessions);
  const learning = byId(merged.packLearning);
  const words = byId(merged.words);
  const attempts = byId(merged.attempts);
  const kept = new Map<string, Backup['undoCheckpoints'][number]>();
  for (const c of [...local.undoCheckpoints, ...remote.undoCheckpoints]) {
    if (kept.has(c.scope)) continue;
    const intact =
      (!c.attemptId || attempts.has(c.attemptId)) &&
      (!c.session || same(sessions.get(c.session.id), c.expectedSession)) &&
      (!c.learning || same(learning.get(c.learning.packId), c.expectedLearning ?? c.learning)) &&
      (!c.word || same(words.get(c.word.id), c.expectedWord)) &&
      c.createdSessions.every((s) => same(sessions.get(s.id), s));
    if (intact) kept.set(c.scope, c);
  }
  return [...kept.values()];
}

/**
 * Merges `local` and `remote` against the acknowledged `base`. Without a usable base, or when the
 * library was reset or restored on either side, the result is `unsupported`.
 */
export function mergeLibraries(
  base: Backup,
  local: Backup,
  remote: Backup,
  choices: Choices = {},
): MergeResult {
  // A reset or a restore replaces the whole library on purpose; it is never mixed with another.
  if (generationOf(local) !== generationOf(remote) || generationOf(base) !== generationOf(local))
    return {
      status: 'unsupported',
      reason: 'The library was reset or restored on one device, so the versions are kept whole.',
    };
  try {
    return merge(base, local, remote, choices);
  } catch (error) {
    if (error instanceof Unsupported) return { status: 'unsupported', reason: error.message };
    throw error;
  }
}
