import { db } from '../db/database';
import { defaultSettings, now, type Word } from '../domain/models';
import { tagKey, tagName, uniqueTags } from '../domain/tags';

export function listTags(words: Word[], catalog: string[] = []) {
  const tags = new Map(catalog.map((name) => [tagKey(name), { name, count: 0 }]));
  for (const word of words) {
    for (const name of uniqueTags(word.tags)) {
      const key = tagKey(name);
      const entry = tags.get(key);
      if (entry) entry.count++;
      else tags.set(key, { name, count: 1 });
    }
  }
  return [...tags.values()].sort((a, b) => a.name.localeCompare(b.name));
}

type TagChange =
  | { kind: 'create'; name: string }
  | { kind: 'rename' | 'merge'; name: string; to: string }
  | { kind: 'delete'; name: string };

export function changeTag(change: TagChange) {
  return db.transaction('rw', [db.words, db.settings], async () => {
    const [words, settings = defaultSettings] = await Promise.all([
      db.words.toArray(),
      db.settings.get('user'),
    ]);
    const catalog = settings.vocabularyTags ?? [];
    const tags = listTags(words, catalog);
    const key = tagKey(change.name);
    const existing = tags.find(({ name }) => tagKey(name) === key);
    if (!key) throw new Error('Enter a tag name.');
    if (change.kind === 'create') {
      if (existing) throw new Error('That tag already exists.');
      await db.settings.put({ ...settings, vocabularyTags: [...catalog, tagName(change.name)] });
      return;
    }
    if (!existing) throw new Error('This tag no longer exists.');
    const replacement = change.kind === 'delete' ? '' : tagName(change.to);
    const conflict = tags.find(({ name }) => tagKey(name) === tagKey(replacement));
    if (change.kind !== 'delete' && !replacement) throw new Error('Enter a tag name.');
    if (change.kind === 'rename' && conflict && tagKey(conflict.name) !== key)
      throw new Error('That tag already exists. Use Merge to combine tags.');
    if (change.kind === 'merge' && (!conflict || tagKey(conflict.name) === key))
      throw new Error('Choose a different existing tag.');
    const next = conflict && change.kind === 'merge' ? conflict.name : replacement;
    const timestamp = now();
    await db.words.bulkPut(
      words
        .filter((word) => word.tags.some((tag) => tagKey(tag) === key))
        .map((word) => ({
          ...word,
          updatedAt: timestamp,
          tags: uniqueTags(
            word.tags.flatMap((tag) => (tagKey(tag) === key ? (next ? [next] : []) : [tag])),
          ),
        })),
    );
    await db.settings.put({
      ...settings,
      vocabularyTags: uniqueTags([...catalog.filter((tag) => tagKey(tag) !== key), next]),
    });
  });
}

export function updateWordTags(ids: string[], tags: string[], remove: boolean) {
  return db.transaction('rw', db.words, async () => {
    const keys = new Set(tags.map(tagKey));
    await db.words
      .where('id')
      .anyOf(ids)
      .modify((word) => {
        const next = remove
          ? word.tags.filter((tag) => !keys.has(tagKey(tag)))
          : uniqueTags([...word.tags, ...tags]);
        if (JSON.stringify(next) === JSON.stringify(word.tags)) return;
        word.tags = next;
        word.updatedAt = now();
      });
  });
}
