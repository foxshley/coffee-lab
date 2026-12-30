import { scalePourAmounts } from '../domain/templates';
import { quantity, validateSchedule } from '../domain/validation';
import { DraftValidationError, readPour, waterMismatch, type EditorDraft } from './editor';
import { modelOverrides, type ModelFields } from './model-settings';
import { displayQuantity, waterBudget } from './pour-display';

export interface ValidationIssue {
  kind: 'water-mismatch' | 'recipe';
  message: string;
}

export type ValidationFeedback =
  | { kind: 'recipe'; message: string }
  | {
      kind: 'water-mismatch';
      target: string;
      scheduled: string;
      difference: string;
      direction: 'short' | 'over target';
      canScale: boolean;
    };

export function validationIssue(cause: unknown): ValidationIssue {
  return {
    kind: cause instanceof DraftValidationError && cause.mismatch ? 'water-mismatch' : 'recipe',
    message: cause instanceof Error ? cause.message : 'This pour schedule could not be simulated.'
  };
}

/** A repair is only offered for a valid schedule with a known mass difference.
 * Report the active validation error first, rather than interpreting its text.
 */
export function feedbackForDraft(
  draft: EditorDraft,
  fields: ModelFields,
  issue: ValidationIssue | null = null
): ValidationFeedback | null {
  if (issue?.kind === 'recipe') return { kind: 'recipe', message: issue.message };

  const mismatch = waterMismatch(draft);
  if (!mismatch) return null;

  const { target, scheduled, remaining } = waterBudget(draft);
  if (target == null || scheduled == null || remaining == null || remaining === 0) {
    return { kind: 'recipe', message: issue?.message ?? mismatch };
  }

  // Scaling invalid input can conceal a separate blocker. Check the schedule
  // and obvious numeric field errors before offering the repair.
  try {
    quantity(draft.coffee ?? NaN, 'coffee_g');
    quantity(draft.temperature ?? NaN, 'temp_c');
    validateSchedule(draft.pours.map(readPour));
    modelOverrides(fields);
  } catch (cause) {
    return {
      kind: 'recipe',
      message: cause instanceof Error ? cause.message : 'Check the recipe values.'
    };
  }

  // Preflight exactly the scaling the button would perform. Reading the
  // proposed amounts also handles recorded durations and rates consistently.
  let canScale = true;
  try {
    const amounts = scalePourAmounts(draft.pours.map(readPour), target);
    validateSchedule(
      draft.pours.map((pour, index) => readPour({ ...pour, grams: amounts[index] }))
    );
  } catch {
    canScale = false;
  }

  return {
    kind: 'water-mismatch',
    canScale,
    target: displayQuantity(target),
    scheduled: displayQuantity(scheduled),
    difference: displayQuantity(Math.abs(remaining)),
    direction: remaining > 0 ? 'short' : 'over target'
  };
}
