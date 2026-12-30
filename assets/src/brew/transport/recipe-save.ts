import type { Recipe } from '../domain/recipe';
import { requestId } from '../domain/request-id';

export interface SaveRequest {
  request_id: string;
  recipe: Recipe;
  expected_revision: number;
}

export interface SaveReply {
  ok: boolean;
  recipe?: Recipe;
  message?: string;
}

export type SaveRecipe = (
  request: SaveRequest,
  reply: (result: SaveReply) => void
) => Promise<unknown> | void;
export interface SaveState {
  pending: boolean;
  message: string;
  saved?: Recipe;
}

const REPLY_TIMEOUT_MS = 15_000;

/** Retrying unchanged data reuses its request ID, even after a lost acknowledgement. */
export function createRecipeSaver(
  send: SaveRecipe,
  notify: (state: SaveState) => void,
  options: { timeoutMs: number; requestId: () => string } = {
    timeoutMs: REPLY_TIMEOUT_MS,
    requestId
  }
) {
  let previous: { signature: string; id: string } | undefined;
  let pending: SaveRequest | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  function finish(state: SaveState) {
    clearTimeout(timeout);
    pending = undefined;
    if (!disposed) notify(state);
  }

  function save(recipe: Recipe, expected: number): void {
    if (pending || disposed) return;

    const signature = JSON.stringify({ recipe, expected });
    if (previous?.signature !== signature) previous = { signature, id: options.requestId() };

    const attempt: SaveRequest = {
      request_id: previous.id,
      recipe,
      expected_revision: expected
    };

    pending = attempt;
    notify({ pending: true, message: 'Saving…' });

    const stillPending = () => !disposed && pending === attempt;
    const unreachable = () => {
      if (stillPending())
        finish({
          pending: false,
          message: 'Could not reach the server. Retry without editing to reuse the request.'
        });
    };

    timeout = setTimeout(() => {
      if (stillPending())
        finish({
          pending: false,
          message: 'No reply received. Retry without changing the draft to reuse the same request.'
        });
    }, options.timeoutMs);

    try {
      send(attempt, (reply) => {
        if (!stillPending()) return;

        if (reply?.ok && reply.recipe) {
          previous = undefined;
          finish({
            pending: false,
            message: `Saved ${reply.recipe.title}, revision ${reply.recipe.revision}. `,
            saved: reply.recipe
          });
        } else {
          finish({
            pending: false,
            message: reply?.message || 'Save failed. Your draft is unchanged.'
          });
        }
      })?.catch(unreachable);
    } catch {
      unreachable();
    }
  }

  return {
    save,
    dispose() {
      disposed = true;
      clearTimeout(timeout);
      pending = undefined;
    }
  };
}
