import { useState } from 'react';
import { GitMerge, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useApp } from '../app/context';
import { Button, Dialog, Empty, Field, IconButton } from '../components/ui';
import { tagKey } from '../domain/tags';
import { changeTag, listTags, updateWordTags } from './tags';
import { TagEditor } from './TagEditor';

type Operation = { kind: 'rename' | 'merge' | 'delete'; name: string };

export function ManageTags({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { words, settings, run } = useApp();
  const tags = listTags(words, settings.vocabularyTags);
  const [query, setQuery] = useState('');
  const [created, setCreated] = useState('');
  const [operation, setOperation] = useState<Operation>();
  const [destination, setDestination] = useState('');
  const [busy, setBusy] = useState(false);
  const visible = tags.filter(({ name }) => tagKey(name).includes(tagKey(query)));
  const count = tags.find(({ name }) => name === operation?.name)?.count ?? 0;
  async function save(change: Parameters<typeof changeTag>[0]) {
    setBusy(true);
    try {
      await run(async () => {
        await changeTag(change);
        setCreated('');
        setOperation(undefined);
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onClose} title="Manage tags">
      <div className="stack">
        <form
          className="inline tag-create"
          onSubmit={(event) => {
            event.preventDefault();
            void save({ kind: 'create', name: created });
          }}
        >
          <input
            aria-label="New tag name"
            placeholder="New tag name…"
            value={created}
            onChange={(event) => setCreated(event.target.value)}
          />
          <Button type="submit" disabled={busy || !tagKey(created)}>
            <Plus size={16} /> Create tag
          </Button>
        </form>
        {!!tags.length && (
          <div className="search">
            <Search size={17} />
            <input
              aria-label="Search tags"
              placeholder="Search tags…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        )}
        {operation && (
          <form
            className="panel stack"
            onSubmit={(event) => {
              event.preventDefault();
              void save({ ...operation, to: destination });
            }}
          >
            <h3>
              {operation.kind === 'delete'
                ? 'Delete'
                : operation.kind === 'rename'
                  ? 'Rename'
                  : 'Merge'}{' '}
              “{operation.name}”
            </h3>
            {operation.kind === 'rename' && (
              <Field label="New name">
                <input
                  required
                  value={destination}
                  onChange={(event) => setDestination(event.target.value)}
                />
              </Field>
            )}
            {operation.kind === 'merge' && (
              <Field label="Merge into">
                <select
                  required
                  value={destination}
                  onChange={(event) => setDestination(event.target.value)}
                >
                  <option value="">Choose a tag</option>
                  {tags
                    .filter(({ name }) => name !== operation.name)
                    .map(({ name }) => (
                      <option key={name}>{name}</option>
                    ))}
                </select>
              </Field>
            )}
            <p className="muted">
              {count} {count === 1 ? 'word' : 'words'}{' '}
              {operation.kind === 'delete'
                ? 'will keep their vocabulary and lose this tag.'
                : 'will be updated.'}
            </p>
            <div className="dialog-actions">
              <Button type="button" variant="ghost" onClick={() => setOperation(undefined)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={operation.kind === 'delete' ? 'destructive' : 'default'}
                disabled={busy}
              >
                {operation.kind === 'delete'
                  ? 'Delete tag'
                  : operation.kind === 'rename'
                    ? 'Rename tag'
                    : 'Merge tags'}
              </Button>
            </div>
          </form>
        )}
        {visible.length ? (
          <ul className="tag-list">
            {visible.map(({ name, count }) => (
              <li key={name}>
                <span>
                  <strong>{name}</strong>
                  <small>
                    {count} {count === 1 ? 'word' : 'words'}
                  </small>
                </span>
                <div className="row-actions">
                  {(
                    [
                      ['rename', Pencil],
                      ['merge', GitMerge],
                      ['delete', Trash2],
                    ] as const
                  ).map(([kind, Icon]) => {
                    const label = `${kind[0].toUpperCase()}${kind.slice(1)} ${name}`;
                    return (
                      <IconButton
                        key={kind}
                        aria-label={label}
                        tooltip={label}
                        disabled={busy || (kind === 'merge' && tags.length < 2)}
                        onClick={() => {
                          setDestination(kind === 'rename' ? name : '');
                          setOperation({ kind, name });
                        }}
                      >
                        <Icon size={16} />
                      </IconButton>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title={tags.length ? 'No matching tags' : 'No tags yet'} />
        )}
      </div>
    </Dialog>
  );
}

export function BulkTags({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const { words, settings, run } = useApp();
  const [chosen, setChosen] = useState<string[]>([]);
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const selection = new Set(ids);
  const available = remove
    ? listTags(words.filter((word) => selection.has(word.id)))
    : listTags(words, settings.vocabularyTags);
  return (
    <Dialog open onOpenChange={onClose} title={`Edit tags for ${ids.length} selected words`}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !chosen.length) return;
          setBusy(true);
          void run(async () => {
            await updateWordTags(ids, chosen, remove);
            onClose();
          }).finally(() => setBusy(false));
        }}
      >
        <Field label="Action">
          <select
            value={remove ? 'remove' : 'add'}
            onChange={(event) => {
              setRemove(event.target.value === 'remove');
              setChosen([]);
            }}
          >
            <option value="add">Add tags</option>
            <option value="remove">Remove tags</option>
          </select>
        </Field>
        <TagEditor
          key={String(remove)}
          value={chosen}
          onChange={setChosen}
          options={available.map(({ name }) => name)}
          allowCreate={!remove}
        />
        <div className="dialog-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !chosen.length}>
            {remove ? 'Remove' : 'Add'} tags
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
