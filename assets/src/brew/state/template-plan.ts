import type { Recipe } from '../domain/recipe';
import { recipeTemplate } from '../domain/templates';
import { applyPourPattern, editableRecipe, type EditorDraft } from './editor';
import { modelFields, type ModelFields } from './model-settings';

export type TemplatePlan = {
  draft: EditorDraft;
  fields: ModelFields;
  kind: 'complete' | 'pattern';
};

/** A complete recipe includes its model. A pour pattern only changes the schedule. */
export function planTemplate(
  key: string,
  draft: EditorDraft,
  fields: ModelFields,
  reference: Recipe
): TemplatePlan {
  const starter = key === 'reference-recipe' ? reference : recipeTemplate(key);

  if (starter) {
    return {
      draft: editableRecipe(starter),
      fields: modelFields(starter.simulation_snapshot),
      kind: 'complete'
    };
  }

  const next = { ...draft };
  applyPourPattern(next, key);
  return { draft: next, fields, kind: 'pattern' };
}
