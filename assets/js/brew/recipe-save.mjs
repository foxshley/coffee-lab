import { simulationSnapshot } from './physics.mjs';

const SAVE_REPLY_TIMEOUT_MS = 15000;

/**
 * Own the draft save request and its idempotency key. The studio supplies the
 * selected recipe and handles the successful transition back to editing.
 */
export function mountRecipeSave(
  root,
  { signal, draft, readModelOverrides, getRecipe, saveRecipe, onSaved }
) {
  const $ = (selector) => root.querySelector(selector);
  const canSave = root.dataset.canSave === 'true';
  const saveNew = $('#brew-save-new');
  const saveRevision = $('#brew-save-revision');
  const saveStatus = $('#brew-save-status');

  let pendingSave = null;
  let saveTimeout = 0;
  let previousRequest = null;

  function syncRevision(recipe) {
    $('#brew-current-revision').textContent = `Revision ${recipe.revision}`;
    saveNew.disabled = !canSave;
    saveRevision.disabled = !canSave;

    if (!canSave) {
      $('#brew-new-slug').disabled = true;
    }
  }

  function unlockSave() {
    clearTimeout(saveTimeout);
    pendingSave = null;
    draft.form.inert = false;
  }

  function handleSave(asNew) {
    const recipe = getRecipe();
    if (!canSave || !recipe || pendingSave) return;
    try {
      const dto = draft.read();
      dto.simulation_snapshot = simulationSnapshot(readModelOverrides());

      const expected = asNew ? 0 : recipe.revision;

      if (asNew) {
        const slug = $('#brew-new-slug').value.trim();

        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80) {
          $('#brew-new-slug').focus();
          throw new Error('Use a unique recipe ID with lowercase letters, numbers and hyphens.');
        }

        dto.recipe_slug = slug;
      }

      // The exact save payload determines the retry identity. Changing any input
      // creates a new explicit request, never an accidental retry.
      const signature = JSON.stringify({ dto, expected });

      if (previousRequest?.signature !== signature) {
        previousRequest = { signature, id: crypto.randomUUID() };
      }

      const attempt = { request_id: previousRequest.id, recipe: dto, expected_revision: expected };
      pendingSave = attempt;
      draft.form.inert = true;
      saveStatus.textContent = 'Saving…';
      saveTimeout = setTimeout(() => {
        if (pendingSave !== attempt) return;
        unlockSave();
        saveStatus.textContent =
          'No reply received. Retry without changing the draft to reuse the same request.';
      }, SAVE_REPLY_TIMEOUT_MS);

      const request = saveRecipe(attempt, (reply) => {
        if (signal.aborted || pendingSave !== attempt) return;
        unlockSave();

        if (reply?.ok && reply.recipe) {
          const saved = reply.recipe;
          onSaved(saved);
          previousRequest = null;

          saveStatus.textContent = `Saved ${saved.title}, revision ${saved.revision}. `;

          const link = root.ownerDocument.createElement('a');
          link.textContent = 'View saved history ↗';
          link.href = `/recipes/${encodeURIComponent(saved.recipe_slug)}?revision=${saved.revision}`;
          saveStatus.append(link);
        } else {
          saveStatus.textContent = reply?.message || 'Save failed. Your draft is unchanged.';
        }
      });
      request?.catch?.(() => {
        if (signal.aborted || pendingSave !== attempt) return;
        unlockSave();
        saveStatus.textContent =
          'Could not reach the server. Retry without editing to reuse the request.';
      });
    } catch (error) {
      unlockSave();
      saveStatus.textContent = error.message || 'Check draft values.';
    }
  }

  saveNew.addEventListener('click', () => handleSave(true), { signal });
  saveRevision.addEventListener('click', () => handleSave(false), { signal });

  function dispose() {
    clearTimeout(saveTimeout);
  }

  return { syncRevision, dispose };
}
