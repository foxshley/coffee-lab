import type { EditorDraft } from './editor';
import { modelKeys, type ModelFields } from './model-settings';

/** Compare editable facts, including incomplete edits, rather than generated UI IDs. */
export function draftFingerprint(draft: EditorDraft, fields: ModelFields): string {
  const { pours, ...recipe } = draft;

  return JSON.stringify({
    recipe,
    pours: pours.map(({ id: _id, ...pour }) => pour),
    model: modelKeys.map((key) => fields[key] ?? null)
  });
}
