import type { EditorDraft } from './editor';
import { modelKeys, type ModelFields } from './model-settings';

/** Compare editable facts, including incomplete edits, rather than generated UI IDs. */
export function draftFingerprint(draft: EditorDraft, fields: ModelFields): string {
  const { pours, ...recipe } = draft;

  return JSON.stringify(
    {
      recipe,
      pours: pours.map(({ id: _id, ...pour }) => pour),
      model: modelKeys.map((key) => fields[key] ?? null)
    },
    // Invalid time text is represented by NaN, not an absent drawdown target.
    // JSON would otherwise serialize both as null and lose the dirty edit.
    (_key, value) =>
      typeof value === 'number' && !Number.isFinite(value)
        ? { invalidNumber: String(value) }
        : value
  );
}
