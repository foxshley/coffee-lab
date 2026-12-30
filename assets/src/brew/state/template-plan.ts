import type { Recipe, RecipeData } from '../domain/recipe';
import { FULL_RECIPE_TEMPLATES, recipeTemplate } from '../domain/templates';
import { applyPourPattern, editableRecipe, type EditorDraft } from './editor';
import { modelFields, type ModelFields } from './model-settings';
import { draftFingerprint } from './draft-fingerprint';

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

/** An equivalent reference already appears in the built-in list. */
export function completeTemplateChoices(reference: Recipe): { key: string; recipe: RecipeData }[] {
  const choices = FULL_RECIPE_TEMPLATES.map(([key]) => ({ key, recipe: recipeTemplate(key)! }));
  const fingerprint = (recipe: RecipeData) =>
    draftFingerprint(editableRecipe(recipe), modelFields(recipe.simulation_snapshot));
  const referenceFingerprint = fingerprint(reference);

  return choices.some(({ recipe }) => fingerprint(recipe) === referenceFingerprint)
    ? choices
    : [{ key: 'reference-recipe', recipe: reference }, ...choices];
}
