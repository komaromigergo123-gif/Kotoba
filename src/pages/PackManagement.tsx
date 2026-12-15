import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Ellipsis } from 'lucide-react';
import { useApp } from '../app/context';
import { openQuickCapture } from '../capture/QuickCapture';
import { useConfirm } from '../components/ConfirmDialog';
import { FolderOptions } from '../components/FolderOptions';
import { Button, Dialog, Field, IconButton } from '../components/ui';
import { db, deletePack } from '../db/database';
import { movePack } from '../db/folders';
import { packSchema, uid, type Pack } from '../domain/models';
import { LearningPreferences } from '../guided/PackSettings';
import { exportPack } from '../transfer/packFormat';
import { unfiledName } from './packFolders';

export type PackActions = {
  add: () => void;
  move: () => void;
  edit: () => void;
  download: () => void;
  preferences: () => void;
  remove: () => void;
};

/**
 * Pack management shared by the pack card and Overview (v0.16.0, PD-05/PD-07): Add word, Move to
 * folder, Export, Edit, Learning preferences and Delete, with their dialogs and confirmations.
 */
export function usePackManagement({
  defaultFolderId,
  afterDelete,
}: { defaultFolderId?: string; afterDelete?: () => void } = {}) {
  const { packs, run, notify } = useApp();
  const [confirm, confirmation] = useConfirm();
  const folders = useLiveQuery(() => db.folders.toArray(), []) ?? [];
  const [moving, setMoving] = useState<string>();
  const [edit, setEdit] = useState<Pack | 'new' | null>(null);
  const [preferences, setPreferences] = useState<string>();
  const movingPack = packs.find((pack) => pack.id === moving);
  const preferencesPack = packs.find((pack) => pack.id === preferences);
  const learning = useLiveQuery(
    () => (preferences ? db.packLearning.get(preferences) : undefined),
    [preferences],
  );
  const actions = (pack: Pack): PackActions => ({
    add: () => openQuickCapture(pack.id),
    move: () => setMoving(pack.id),
    edit: () => setEdit(pack),
    download: () =>
      void run(async () => {
        const warning = await exportPack(pack);
        if (warning) notify(warning);
      }),
    preferences: () => setPreferences(pack.id),
    remove: () =>
      void confirm({
        title: `Delete pack “${pack.name}”?`,
        message: 'Its vocabulary and practice history will be kept.',
        confirmLabel: 'Delete pack',
        destructive: true,
        action: () =>
          run(async () => {
            await deletePack(pack.id);
            afterDelete?.();
          }),
      }),
  });
  const dialogs = (
    <>
      <Dialog title="Move to folder" open={!!movingPack} onOpenChange={() => setMoving(undefined)}>
        {movingPack && (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              const destination =
                String(new FormData(event.currentTarget).get('folder') || '') || undefined;
              void run(async () => {
                await movePack(movingPack.id, destination);
                setMoving(undefined);
              });
            }}
          >
            <p className="muted">
              {movingPack.name} ·{' '}
              {folders.find((item) => item.id === movingPack.folderId)?.name ?? unfiledName}
            </p>
            <Field label="Destination folder">
              <select name="folder" defaultValue={movingPack.folderId ?? ''}>
                <FolderOptions folders={folders} />
              </select>
            </Field>
            <Button type="submit">Move pack</Button>
          </form>
        )}
      </Dialog>
      <Dialog
        open={!!edit}
        onOpenChange={() => setEdit(null)}
        title={edit === 'new' ? 'New pack' : 'Edit pack'}
      >
        {edit && (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(async () => {
                const fields = packSchema.pick({ name: true, description: true }).parse({
                  name: String(f.get('name')),
                  description: String(f.get('description')),
                });
                const id = edit === 'new' ? uid() : edit.id;
                await db.transaction('rw', db.tables, async () => {
                  if (edit === 'new') await db.packs.add({ id, ...fields, starter: false });
                  else if (!(await db.packs.update(id, fields)))
                    throw new Error('This pack was removed.');
                  await movePack(id, String(f.get('folder') || '') || undefined);
                });
                setEdit(null);
              });
            }}
          >
            <Field label="Pack name">
              <input name="name" required defaultValue={edit === 'new' ? '' : edit.name} />
            </Field>
            <Field label="Description">
              <textarea name="description" defaultValue={edit === 'new' ? '' : edit.description} />
            </Field>
            <Field label="Pack folder">
              <select
                name="folder"
                defaultValue={edit === 'new' ? (defaultFolderId ?? '') : (edit.folderId ?? '')}
              >
                <FolderOptions folders={folders} />
              </select>
            </Field>
            <p className="muted">
              Assign words from Vocabulary using the bulk pack action or the word editor.
            </p>
            <Button type="submit">Save pack</Button>
          </form>
        )}
      </Dialog>
      <Dialog
        open={!!preferencesPack}
        onOpenChange={() => setPreferences(undefined)}
        title="Learning preferences"
      >
        {preferencesPack && (
          <div className="stack">
            <p className="muted">{preferencesPack.name}</p>
            <LearningPreferences
              key={preferencesPack.id}
              packId={preferencesPack.id}
              preferences={learning?.preferences}
            />
          </div>
        )}
      </Dialog>
      {confirmation}
    </>
  );
  return { actions, dialogs, openNew: () => setEdit('new'), openPreferences: setPreferences };
}

/** The Manage pack menu: management only; learning lives on the card and in Overview. */
export function ManagePackMenu({ pack, actions }: { pack: Pack; actions: PackActions }) {
  const [open, setOpen] = useState(false);
  const item = (label: string, action: () => void, destructive = false) => (
    <Button
      key={label}
      variant="ghost"
      className={destructive ? 'pack-danger' : undefined}
      onClick={() => {
        setOpen(false);
        action();
      }}
    >
      {label}
    </Button>
  );
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title="Manage pack"
      className="pack-action-dialog"
      trigger={
        <IconButton className="pack-more" tooltip="Manage pack" aria-label={`Manage ${pack.name}`}>
          <Ellipsis size={22} />
        </IconButton>
      }
    >
      {open && (
        <div className="pack-menu">
          <p className="muted pack-menu-name">{pack.name}</p>
          <div role="group" aria-label="Pack management">
            {item('Add word', actions.add)}
            {item('Learning preferences', actions.preferences)}
            {item('Move to folder', actions.move)}
            {item('Export pack', actions.download)}
            {item('Edit pack', actions.edit)}
            {item('Delete pack', actions.remove, true)}
          </div>
        </div>
      )}
    </Dialog>
  );
}
