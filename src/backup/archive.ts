import Dexie from 'dexie';
import { db } from '../db/database';
import { lastChange } from '../db/changeLog';
import { utf8Length } from '../domain/utf8';
import { cleanCorrection, cleanSession } from '../domain/legacyVocabulary';
import { now, type Session } from '../domain/models';
import { reconcileHistoricalReviews } from '../guided/reconcile';
import { EMPTY_DIGEST, rowHash, toggle } from '../sync/rowHash';
import {
  backupTables,
  BACKUP_VERSION,
  checkBackup,
  readCheckpoints,
  requiredTables,
  rowSchemas,
  type Backup,
  type BackupTable,
} from './snapshot';

/**
 * Backup files (v0.18.0, issue #27 phase 2). A backup is the same portable JSON as before, one row
 * per line and compressed with gzip. It is written, checked and read row by row, so neither side
 * ever holds the whole library, its text or a second copy of it: only an index of the references
 * between rows stays in memory. Plain JSON files of every earlier version are read as well.
 */

/** The most expanded JSON one backup may hold: well above the 192 MiB an account synchronizes. */
export const MAX_BACKUP_BYTES = 512 * 1024 * 1024;
/** Files written without compression, and earlier formats, are handled whole and stay below this. */
export const MAX_PLAIN_BACKUP_BYTES = 128 * 1024 * 1024;

const mib = (bytes: number) => {
  const value = bytes / (1024 * 1024);
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
};
export class BackupCapacityError extends Error {
  constructor(
    readonly bytes: number,
    readonly limit: number,
  ) {
    super(
      `Backup is ${mib(bytes)} MiB, above the ${mib(limit)} MiB limit for full backups. Nothing was written or replaced.`,
    );
    this.name = 'BackupCapacityError';
  }
}
export class UnreadableBackupError extends Error {
  constructor(message = 'This file is not a readable Kotoba backup. Nothing was replaced.') {
    super(message);
    this.name = 'UnreadableBackupError';
  }
}
export const damaged = () =>
  new UnreadableBackupError('This backup file is damaged or incomplete. Nothing was replaced.');

export const canCompress = () =>
  typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
/** The largest library this browser can write as a backup file. */
export const backupLimit = () => (canCompress() ? MAX_BACKUP_BYTES : MAX_PLAIN_BACKUP_BYTES);

/** Text handed to the compressor, or rows saved, at a time. */
const CHUNK_CHARS = 256 * 1024;
const SLICE_MS = 12;
let sliceStart = 0;
/** Lets the page paint and react during long work, without a delay per row. */
async function breathe() {
  if (performance.now() - sliceStart < SLICE_MS) return;
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  sliceStart = performance.now();
}

type Row = Record<string, unknown>;
const rowKeyOf = (table: BackupTable, row: Row) =>
  String(
    table === 'metadata'
      ? row.key
      : table === 'packLearning'
        ? row.packId
        : table === 'undoCheckpoints'
          ? row.scope
          : row.id,
  );

/**
 * What the reference checks of a backup need, without the content they do not. The rows keep their
 * shape, so `checkBackup` applies its one set of rules to a file of any size.
 */
class LibraryIndex {
  private readonly rows = Object.fromEntries(
    backupTables.map((name) => [name, [] as unknown[]]),
  ) as Record<BackupTable, unknown[]>;
  private readonly strings = new Map<string, string>();
  /** Answers shown as feedback right now, whose saved rows are compared in full. */
  private readonly feedback = new Set<string>();
  digest = EMPTY_DIGEST;

  /** One string per distinct ID: parsed rows repeat the same few many thousand times. */
  private readonly same = (id: string) => {
    const known = this.strings.get(id);
    if (known !== undefined) return known;
    this.strings.set(id, id);
    return id;
  };
  private readonly target = ({ id }: { id: string }) => ({ id: this.same(id) });
  private session(row: Session) {
    if (row.status === 'active' && row.feedback) this.feedback.add(row.feedback.id);
    return {
      id: this.same(row.id),
      status: row.status,
      guided: row.guided,
      officialExam: row.officialExam,
      exam: row.exam,
      index: row.index,
      resolved: row.resolved,
      deletedVocabularyIds: row.deletedVocabularyIds,
      feedback: row.feedback,
      revision: row.revision,
      questions: row.questions.map((q) => ({
        id: this.same(q.id),
        targets: q.targets.map(this.target),
        choices: q.choices.map(this.target),
        ...(q.example && { example: { vocabularyIds: q.example.vocabularyIds.map(this.same) } }),
      })),
    };
  }
  add(table: BackupTable, row: Row, text: string) {
    this.digest = toggle(this.digest, rowHash(`${table}/${rowKeyOf(table, row)}`, text));
    this.rows[table].push(this.reduce(table, row));
  }
  private reduce(table: BackupTable, row: Row): unknown {
    const { same } = this;
    switch (table) {
      case 'words':
        return { id: same(row.id as string), packIds: (row.packIds as string[]).map(same) };
      case 'examples':
        return {
          id: row.id,
          vocabularyIds: (row.vocabularyIds as string[]).map(same),
        };
      case 'sessions':
        return this.session(row as unknown as Session);
      case 'attempts':
        return this.feedback.has(row.id as string)
          ? row
          : {
              id: row.id,
              sessionId: same(row.sessionId as string),
              questionId: same(row.questionId as string),
              vocabularyId: same(row.vocabularyId as string),
            };
      case 'studyTime':
        return { id: row.id };
      case 'corrections':
        return { id: row.id, attempt: { id: (row.attempt as Row).id } };
      default:
        return row;
    }
  }
  counts() {
    return Object.fromEntries(
      backupTables.map((name) => [name, this.rows[name].length]),
    ) as BackupCounts;
  }
  ids(table: BackupTable) {
    return this.rows[table].map((row) => (row as { id: string }).id);
  }
  /** Checks every reference; returns the interrupted reviews an earlier version left active. */
  check(version: number, exportedAt: string) {
    const library = { format: 'kotoba', version, exportedAt, ...this.rows } as unknown as Backup;
    if (library.words.length > 100_000) throw new Error('A backup holds at most 100,000 words.');
    const reconciled = reconcileHistoricalReviews(library.sessions, library.packLearning);
    const ended = reconciled
      .filter((session, i) => session !== library.sessions[i])
      .map(({ id }) => id);
    library.sessions = reconciled;
    checkBackup(library);
    return new Set(ended);
  }
}
export type BackupCounts = Record<BackupTable, number>;

/** The rows of a library in portable form, in pieces. */
type Source = (table: BackupTable) => AsyncIterable<unknown[]> | Iterable<unknown[]>;

const portableRow: Partial<Record<BackupTable, (row: never) => unknown>> = {
  sessions: cleanSession,
  corrections: cleanCorrection,
  settings: (row: Backup['settings'][number]) => ({
    ...row,
    pronunciation: row.pronunciation ? { ...row.pronunciation, voiceURI: '' } : undefined,
  }),
};
const SESSIONS_AT_ONCE = 40;
const ROWS_AT_ONCE = 1000;
const pieceSize = (table: BackupTable) => (table === 'sessions' ? SESSIONS_AT_ONCE : ROWS_AT_ONCE);
/** The rows of a table after a key, in primary key order. */
type ReadPiece = (table: BackupTable, after?: string) => Promise<Row[]>;
const readPiece: ReadPiece = async (table, after) => {
  if (table === 'undoCheckpoints')
    return after === undefined
      ? ((await db.transaction('r', db.library, readCheckpoints)) as unknown as Row[])
      : [];
  const store = db.table(table);
  const rows = after === undefined ? store.orderBy(':id') : store.where(':id').above(after);
  return rows.limit(pieceSize(table)).toArray();
};
/** Reads the device's library piece by piece; by default each in a short transaction of its own,
 *  so an answer never waits for a backup. */
const deviceSource = (read: ReadPiece = readPiece): Source =>
  async function* (table) {
    const clean = portableRow[table] as ((row: unknown) => unknown) | undefined;
    let after: string | undefined;
    for (;;) {
      const rows = await read(table, after);
      if (!rows.length) return;
      yield clean ? rows.map(clean) : rows;
      if (rows.length < pieceSize(table)) return;
      after = rowKeyOf(table, rows.at(-1)!);
    }
  };
/**
 * Runs `work` with a reader whose pieces all come from one read transaction, for a library that
 * does not stop changing. Only one piece is in memory at a time, however large the library is;
 * what others write meanwhile waits for the end of `work`.
 */
async function withFrozenLibrary<T>(work: (read: ReadPiece) => Promise<T>) {
  type Ask = {
    table: BackupTable;
    after?: string;
    resolve: (rows: Row[]) => void;
    reject: (error: unknown) => void;
  };
  let ask: Ask | undefined;
  let wake: () => void = () => undefined;
  let failure: { error: unknown } | undefined;
  let result: { value: T } | { error: unknown } | undefined;
  const next = () => (ask || result ? undefined : new Promise<void>((done) => (wake = done)));
  const read: ReadPiece = (table, after) =>
    new Promise((resolve, reject) => {
      if (failure) return reject(failure.error);
      ask = { table, after, resolve, reject };
      wake();
    });
  let seq = 0;
  await db
    .transaction('r', db.library, async () => {
      seq = await lastChange(db.changeLog);
      void work(read)
        .then(
          (value) => (result = { value }),
          (error: unknown) => (result = { error }),
        )
        .then(() => wake());
      for (;;) {
        // Keeps the transaction open while the piece before is checked and compressed.
        await Dexie.waitFor(next());
        const { table, after, resolve } = ask ?? {};
        ask = undefined;
        if (!table) break;
        resolve!(await readPiece(table, after));
      }
    })
    .catch((error: unknown) => {
      failure = { error };
      ask?.reject(error);
      throw error;
    });
  if (result && 'value' in result) return { value: result.value, seq };
  throw (result as { error: unknown }).error;
}
const objectSource = (library: Backup): Source =>
  function* (table) {
    const rows = library[table] ?? [];
    const size = pieceSize(table);
    for (let at = 0; at < rows.length; at += size) yield rows.slice(at, at + size);
  };

export type PackedBackup = {
  file: Blob;
  compressed: boolean;
  /** The size of the expanded JSON. */
  expanded: number;
  savedAt: string;
  counts: BackupCounts;
  /** Equal for equal libraries, whenever they were saved. */
  digest: string;
  /** The change log entry the library was read at; absent for a library that is not the device's. */
  seq?: number;
};

async function pack(source: Source, savedAt: string, limit: number): Promise<PackedBackup> {
  const compressed = canCompress();
  const encoder = new TextEncoder();
  const parts: string[] = [];
  const pipe = compressed ? new CompressionStream('gzip') : undefined;
  const written = pipe && new Response(pipe.readable).blob();
  // A failure is reported by the write that meets it.
  written?.catch(() => undefined);
  const writer = pipe?.writable.getWriter();
  const index = new LibraryIndex();
  let expanded = 0;
  let pending = '';
  const flush = async () => {
    if (writer) await writer.write(encoder.encode(pending));
    else parts.push(pending);
    pending = '';
  };
  const write = async (text: string) => {
    expanded += utf8Length(text);
    if (expanded > limit) throw new BackupCapacityError(expanded, limit);
    pending += text;
    if (pending.length >= CHUNK_CHARS) await flush();
  };
  try {
    await write(
      `{"format":"kotoba","version":${BACKUP_VERSION},"exportedAt":${JSON.stringify(savedAt)}`,
    );
    for (const table of backupTables) {
      await write(`,\n"${table}":[`);
      let first = true;
      for await (const rows of source(table))
        for (const raw of rows) {
          const row = rowSchemas[table].parse(raw) as Row;
          const text = JSON.stringify(row);
          index.add(table, row, text);
          await write((first ? '\n' : ',\n') + text);
          first = false;
          await breathe();
        }
      await write(']');
    }
    index.check(BACKUP_VERSION, savedAt);
    await write('}\n');
    await flush();
    await writer?.close();
    return {
      file: written
        ? new Blob([await written], { type: 'application/gzip' })
        : new Blob(parts, { type: 'application/json' }),
      compressed,
      expanded,
      savedAt,
      counts: index.counts(),
      digest: index.digest,
    };
  } catch (error) {
    await writer?.abort(error).catch(() => undefined);
    throw error;
  }
}

/** The device's library as a checked backup file of one moment. */
export async function packLibrary(limit = backupLimit()): Promise<PackedBackup> {
  const position = () => db.transaction('r', db.changeLog, () => lastChange(db.changeLog));
  for (let round = 0; round < 2; round++) {
    const seq = await position();
    try {
      const packed = await pack(deviceSource(), now(), limit);
      if ((await position()) === seq) return { ...packed, seq };
    } catch (error) {
      // Rows read before and after a change can contradict each other; read them again.
      if ((await position()) === seq) throw error;
    }
  }
  // The library keeps changing, such as during practice in another tab: hold it still, and still
  // never read it whole.
  const { value, seq } = await withFrozenLibrary((read) => pack(deviceSource(read), now(), limit));
  return { ...value, seq };
}
/** A library held in memory, such as a copy synchronization saved, as a checked backup file. */
export const packObject = (library: Backup, limit = backupLimit()) => {
  const sessions = reconcileHistoricalReviews(library.sessions, library.packLearning);
  return pack(objectSource({ ...library, sessions }), library.exportedAt, limit);
};

// Reading ------------------------------------------------------------------------------------

/** Splits a JSON object into its fields and, for known tables, their rows, as text arrives. */
class LibraryScanner {
  private buffer = '';
  private at = 0;
  private start = -1;
  private depth = 0;
  private quoted = false;
  private state: 'open' | 'key' | 'value' | 'rows' | 'next' | 'done' = 'open';
  private name = '';
  constructor(
    private readonly onField: (name: string, value: unknown) => void,
    private readonly onTable: (name: string) => void,
    private readonly onRow: (name: string, text: string) => void,
  ) {}
  get finished() {
    return this.state === 'done';
  }
  push(chunk: string) {
    // Keep only the unfinished value from earlier chunks.
    const from = this.start < 0 ? this.at : this.start;
    this.buffer = this.buffer.slice(from) + chunk;
    this.at -= from;
    if (this.start >= 0) this.start = 0;
    // No single value of a real backup comes near this; it would have to be held whole.
    if (this.buffer.length > MAX_PLAIN_BACKUP_BYTES)
      throw new BackupCapacityError(this.buffer.length, MAX_PLAIN_BACKUP_BYTES);
    const { buffer } = this;
    for (; this.at < buffer.length; this.at++) {
      const code = buffer.charCodeAt(this.at);
      if (this.quoted) {
        const end = buffer.indexOf('"', this.at);
        if (end < 0) {
          // A trailing run of backslashes decides about the next chunk's first character.
          this.at = buffer.length;
          while (this.at > 0 && buffer.charCodeAt(this.at - 1) === 92) this.at--;
          return;
        }
        let slashes = 0;
        while (buffer.charCodeAt(end - 1 - slashes) === 92) slashes++;
        this.at = end;
        if (slashes % 2 === 0) this.quoted = false;
        continue;
      }
      if (this.start < 0) {
        if (code === 32 || (code >= 9 && code <= 13)) continue;
        if (this.state === 'done') throw new UnreadableBackupError();
        if (this.state === 'open') {
          if (code === 0xfeff) continue;
          if (code !== 123) throw new UnreadableBackupError();
          this.state = 'key';
          continue;
        }
        if (this.state === 'next') {
          if (code === 125) this.state = 'done';
          else if (code === 44) this.state = 'key';
          else throw new UnreadableBackupError();
          continue;
        }
        if (this.state === 'rows') {
          if (code === 44) continue;
          if (code === 93) {
            this.state = 'next';
            continue;
          }
        }
        if (this.state === 'value' && code === 91 && isTable(this.name)) {
          this.state = 'rows';
          this.onTable(this.name);
          continue;
        }
        this.start = this.at;
        this.depth = 0;
      }
      if (code === 34) this.quoted = true;
      else if (code === 123 || code === 91) this.depth++;
      else if ((code === 125 || code === 93) && this.depth) this.depth--;
      else if (!this.depth && this.ends(code)) this.end(code);
    }
  }
  private ends(code: number) {
    return this.state === 'key'
      ? code === 58
      : code === 44 || code === (this.state === 'rows' ? 93 : 125);
  }
  private end(code: number) {
    const text = this.buffer.slice(this.start, this.at);
    this.start = -1;
    if (this.state === 'rows') {
      this.onRow(this.name, text);
      if (code === 93) this.state = 'next';
      return;
    }
    const value = parse(text);
    if (this.state === 'key') {
      if (typeof value !== 'string') throw new UnreadableBackupError();
      this.name = value;
      this.state = 'value';
      return;
    }
    this.onField(this.name, value);
    this.state = code === 125 ? 'done' : 'key';
  }
}
const isTable = (name: string): name is BackupTable =>
  (backupTables as readonly string[]).includes(name);
function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new UnreadableBackupError();
  }
}

/** Thrown to read a file of an earlier format, or an unusual order, whole. */
class NeedsWholeFile extends Error {}

export type BackupContents = {
  exportedAt: string;
  counts: BackupCounts;
  digest: string;
  /** Sessions to save as ended: reviews an earlier version left active (see `check`). */
  ended: Set<string>;
  wordIds: string[];
  attemptIds: string[];
};
/** Takes the rows of a file that is being read. A file read a second time starts with `reset`. */
export type RowSink = {
  save: (table: BackupTable, rows: Row[]) => Promise<void>;
  reset: () => Promise<void>;
};
const nowhere: RowSink = { save: async () => undefined, reset: async () => undefined };

/**
 * The text of a file in pieces, counted as it expands: whatever a compressed file claims to be, it
 * is never expanded beyond `limit`.
 */
export async function* textOf(file: Blob, gzip: boolean, limit: number) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const stream = gzip
    ? file.stream().pipeThrough(new DecompressionStream('gzip') as never)
    : file.stream();
  const reader = (stream as ReadableStream<Uint8Array>).getReader();
  let expanded = 0;
  try {
    for (;;) {
      let step: ReadableStreamReadResult<Uint8Array>;
      let text: string;
      try {
        step = await reader.read();
        expanded += step.value?.byteLength ?? 0;
        text = expanded > limit ? '' : decoder.decode(step.value, { stream: !step.done });
      } catch {
        // A wrong checksum, a cut-off file or bytes that are no text.
        throw damaged();
      }
      if (expanded > limit) throw new BackupCapacityError(expanded, limit);
      yield text;
      if (step.done) return;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function isGzip(file: Blob) {
  const [a, b] = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  return a === 0x1f && b === 0x8b;
}

/**
 * Reads a current-format backup row by row, checks every row and reference, and hands the rows to
 * `sink` in pieces. Nothing about the library changes here.
 */
async function readStream(
  file: Blob,
  gzip: boolean,
  limit: number,
  sink: RowSink,
): Promise<BackupContents> {
  const header: Record<string, unknown> = {};
  const seen = new Set<string>();
  const index = new LibraryIndex();
  let queue: { table: BackupTable; text: string }[] = [];
  const scanner = new LibraryScanner(
    (name, value) => {
      header[name] = value;
    },
    (name) => {
      if (seen.has(name)) throw new UnreadableBackupError();
      seen.add(name);
      if (header.format !== 'kotoba' || typeof header.version !== 'number')
        throw new NeedsWholeFile();
      if (header.version > BACKUP_VERSION) throw newerVersion();
      if (header.version < BACKUP_VERSION) throw new NeedsWholeFile();
      if (name === 'attempts' && !seen.has('sessions')) throw new NeedsWholeFile();
    },
    (table, text) => {
      queue.push({ table: table as BackupTable, text });
    },
  );
  let batch: Row[] = [];
  let batchTable: BackupTable | undefined;
  let batchChars = 0;
  const save = async () => {
    if (batchTable && batch.length) await sink.save(batchTable, batch);
    batch = [];
    batchChars = 0;
  };
  const drain = async () => {
    const rows = queue;
    queue = [];
    for (const { table, text } of rows) {
      const row = rowSchemas[table].parse(parse(text)) as Row;
      index.add(table, row, JSON.stringify(row));
      if (table !== batchTable || batchChars > CHUNK_CHARS * 4) await save();
      batchTable = table;
      batch.push(row);
      batchChars += text.length;
      await breathe();
    }
  };
  for await (const text of textOf(file, gzip, limit)) {
    scanner.push(text);
    await drain();
  }
  if (!scanner.finished) throw damaged();
  if (header.format !== 'kotoba' || header.version !== BACKUP_VERSION) throw new NeedsWholeFile();
  if (requiredTables.some((name) => !seen.has(name))) throw new UnreadableBackupError();
  await save();
  const exportedAt = typeof header.exportedAt === 'string' ? header.exportedAt : '';
  return describe(index, exportedAt);
}
const newerVersion = () =>
  new Error('Update Kotoba to open data saved by a newer version. Local data is preserved.');
function describe(index: LibraryIndex, exportedAt: string): BackupContents {
  const ended = index.check(BACKUP_VERSION, exportedAt);
  return {
    exportedAt,
    ended,
    counts: index.counts(),
    digest: index.digest,
    wordIds: index.ids('words'),
    attemptIds: index.ids('attempts'),
  };
}

/** Checks a backup file completely and hands its rows to `sink`. */
export async function readBackup(
  file: Blob,
  sink: RowSink = nowhere,
  limit = MAX_BACKUP_BYTES,
): Promise<BackupContents> {
  if (file.size > limit) throw new BackupCapacityError(file.size, limit);
  const gzip = await isGzip(file);
  if (gzip && !canCompress())
    throw new Error(
      'This browser cannot open compressed backups. Update the browser, or unpack the file first. Nothing was replaced.',
    );
  try {
    return await readStream(file, gzip, limit, sink);
  } catch (error) {
    if (!(error instanceof NeedsWholeFile)) throw error;
  }
  // Rows may already have been handed over before the file turned out to need this.
  await sink.reset();
  const { readBackupText } = await import('./capacity');
  const library = await readBackupText(file, Math.min(limit, MAX_PLAIN_BACKUP_BYTES), gzip);
  return readObject(library, sink);
}
/** An already validated library of any earlier format, handed on like a file's. */
export async function readObject(library: Backup, sink: RowSink): Promise<BackupContents> {
  const index = new LibraryIndex();
  const rowsOf = objectSource(library);
  for (const table of backupTables)
    for await (const rows of rowsOf(table)) {
      for (const row of rows as Row[]) index.add(table, row, JSON.stringify(row));
      await sink.save(table, rows as Row[]);
      await breathe();
    }
  return {
    exportedAt: library.exportedAt,
    ended: new Set(),
    counts: index.counts(),
    digest: index.digest,
    wordIds: index.ids('words'),
    attemptIds: index.ids('attempts'),
  };
}
