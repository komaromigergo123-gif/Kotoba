import type { Preview, PreviewRow } from './files';

export const isDuplicate = (row: PreviewRow) =>
  row.kind === 'duplicate' || row.kind === 'update' || row.kind === 'unchanged';

export function unresolvedDuplicate(row: PreviewRow) {
  return isDuplicate(row) && row.action !== 'new' && !row.targetId;
}

export function resolveDuplicates(preview: Preview, action: PreviewRow['action']): Preview {
  return {
    ...preview,
    rows: preview.rows.map((row) =>
      isDuplicate(row)
        ? {
            ...row,
            action,
            targetId:
              row.targetId ?? (row.candidates.length === 1 ? row.candidates[0].id : undefined),
          }
        : row,
    ),
  };
}

export function importSummary(preview: Preview) {
  return {
    new: preview.rows.filter((r) => r.kind !== 'invalid' && r.action === 'new').length,
    overwrite: preview.rows.filter((r) => r.kind !== 'invalid' && r.action === 'update').length,
    skip: preview.rows.filter((r) => r.kind !== 'invalid' && r.action === 'skip').length,
    invalid: preview.rows.filter((r) => r.kind === 'invalid' && !r.omitted).length,
    omitted: preview.rows.filter((r) => r.omitted).length,
    unresolved: preview.rows.filter(unresolvedDuplicate).length,
  };
}
