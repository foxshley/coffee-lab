<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { mountInspectorNavigation } from './inspector-navigation';
  import type { ModelFields } from '../state/model-settings';
  import type { Recipe } from '../domain/recipe';
  import type { SaveState } from '../transport/recipe-save';
  import EquipmentFields from './EquipmentFields.svelte';
  import PourSettings from './PourSettings.svelte';
  import InspectorHeading from './InspectorHeading.svelte';
  import type { Catalog } from '../domain/catalog';
  import ModelSettings from './ModelSettings.svelte';
  import TemplatePicker from './TemplatePicker.svelte';
  import { scaleDraftPours, waterMismatch, type EditorDraft } from '../state/editor';

  interface Props {
    draft: EditorDraft;
    fields: ModelFields;
    recipe: Recipe;
    reference: Recipe;
    catalog: Catalog;
    canSave: boolean;
    localLibrary?: boolean;
    canUpdate?: boolean;
    hidden: boolean;
    saveState: SaveState;
    error: string;
    onError: (message: string) => void;
    onStart: () => void;
    onSave: (newSlug?: string) => void;
  }

  let {
    draft = $bindable(),
    fields = $bindable(),
    recipe,
    reference,
    catalog,
    canSave,
    localLibrary = false,
    canUpdate = true,
    hidden,
    saveState,
    error,
    onError,
    onStart,
    onSave
  }: Props = $props();

  let form: HTMLFormElement;
  let warning: HTMLParagraphElement;
  let startButton: HTMLButtonElement;
  let slug = $state('');
  let mismatch = $derived(waterMismatch(draft));
  let message = $derived(error || mismatch);

  onMount(() => mountInspectorNavigation(form));

  async function focusWarning() {
    await tick();
    warning?.focus({ preventScroll: true });
  }

  // Native validity checks retain browser input constraints. Recipe-level
  // rules live in the typed editor and do not inspect DOM values.
  function validForm(): boolean {
    const invalid = form.querySelector<HTMLInputElement | HTMLSelectElement>(
      'input:invalid, select:invalid'
    );
    if (!invalid) return true;

    const details = invalid.closest('details');
    if (details) {
      details.open = true;
    } else {
      const open = form.querySelector<HTMLDetailsElement>('.brew-tool-rail > details[open]');
      if (open) open.open = false;
    }
    const label =
      invalid.getAttribute('aria-label') || invalid.closest('label')?.textContent?.trim();
    onError(`${label || 'Invalid recipe value'}: ${invalid.validationMessage}`);
    void tick().then(() => {
      invalid.reportValidity();
      if (!details) void focusWarning();
    });

    return false;
  }

  function start(event: SubmitEvent) {
    event.preventDefault();
    if (!validForm()) return;

    onStart();
    if (mismatch) void focusWarning();
  }

  function save(asNew: boolean) {
    if (!validForm()) return;

    onSave(asNew ? slug.trim() : undefined);
  }

  function scalePours() {
    try {
      scaleDraftPours(draft);
      onError('');
      startButton.focus({ preventScroll: true });
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Could not scale pours.');
      void focusWarning();
    }
  }

  async function editPours() {
    const details = form.querySelector<HTMLDetailsElement>('#brew-pour-details');
    if (details) details.open = true;

    await tick();
    const firstAmount = form.querySelector<HTMLInputElement>('[data-pour="grams"]');
    firstAmount?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    firstAmount?.focus({ preventScroll: true });
  }
</script>

<form
  id="brew-setup"
  bind:this={form}
  novalidate
  {hidden}
  inert={saveState.pending}
  onsubmit={start}
  oninput={() => onError('')}
  onchange={() => onError('')}
>
  <div class="brew-measures" role="group" aria-label="Brew measurements">
    <label class="brew-measure" title="Edit coffee dose">
      <span class="brew-measure-value">
        <input
          id="brew_coffee_g"
          name="brew[coffee_g]"
          aria-label="Dose (g)"
          type="number"
          min="0.000001"
          max="1000"
          step="0.000001"
          bind:value={draft.coffee}
          required
        />
        <span aria-hidden="true">g</span>
      </span>
      <span class="brew-measure-label">Dose</span>
    </label>

    <label class="brew-measure" title="Edit water amount">
      <span class="brew-measure-value">
        <input
          id="brew_water_g"
          name="brew[water_g]"
          aria-label="Water (g)"
          type="number"
          min="0.000001"
          max="5000"
          step="0.000001"
          aria-invalid={mismatch ? 'true' : undefined}
          aria-describedby={mismatch ? 'brew-error' : undefined}
          bind:value={draft.water}
          required
        />
        <span aria-hidden="true">g</span>
      </span>
      <span class="brew-measure-label">Water</span>
    </label>

    <label class="brew-measure" title="Edit temperature">
      <span class="brew-measure-value">
        <input
          id="brew_temp_c"
          name="brew[temp_c]"
          aria-label="Temperature (°C)"
          type="number"
          min="0"
          max="100"
          step="0.000001"
          bind:value={draft.temperature}
          required
        />
        <span aria-hidden="true">°C</span>
      </span>
      <span class="brew-measure-label">Temp</span>
    </label>

    <label class="brew-measure" title="Edit grinder setting">
      <span class="brew-measure-value">
        <input
          id="brew_grind_setting"
          name="brew[grind_setting]"
          aria-label="Grind setting"
          type="text"
          inputmode="decimal"
          maxlength="40"
          placeholder="—"
          bind:value={draft.grindSetting}
        />
      </span>
      <span class="brew-measure-label">Grind</span>
    </label>
  </div>

  <div class="brew-start-action">
    <button
      id="brew-start"
      class="brew-primary"
      type="submit"
      title="Preview the brew at 6× speed"
      bind:this={startButton}
    >
      Simulate brew <span aria-hidden="true">→</span>
    </button>
  </div>

  <div id="brew-validation" class="brew-validation" hidden={!message}>
    <div class="brew-validation-copy">
      <span class="brew-validation-icon" aria-hidden="true">!</span>
      <p
        id="brew-error"
        class="brew-error"
        role="alert"
        tabindex="-1"
        hidden={!message}
        bind:this={warning}
      >
        {message}
      </p>
    </div>
    <div id="brew-water-actions" class="brew-validation-actions" hidden={!mismatch}>
      <button id="brew-rescale-pours" type="button" onclick={scalePours}>Scale pours</button>
      <button id="brew-edit-pours" type="button" onclick={editPours}>Edit pours</button>
    </div>
  </div>

  <div class="brew-tool-rail">
    <TemplatePicker bind:draft {reference} />
    <EquipmentFields bind:draft {catalog} />
    <PourSettings bind:draft />
    <ModelSettings bind:fields />

    <details class="brew-details" id="brew-save-details" name="brew-tools">
      <summary>{canSave ? 'Save' : 'Preview'}</summary>

      <section class="brew-detail-body brew-inspector" aria-label="Save recipe">
        <InspectorHeading title={canSave ? 'Save recipe' : 'Preview'} />
        <p id="brew-current-revision" hidden={!canSave || !canUpdate}>Revision {recipe.revision}</p>
        {#if canSave}
          <p id="brew-draft-note">
            {localLibrary
              ? 'Recipes are stored in this browser. Export a backup from the library.'
              : "Save when you're happy with your recipe. Earlier versions and their settings are kept."}
          </p>
        {/if}
        <p id="brew-save-hint">
          {canSave
            ? canUpdate
              ? 'Update this recipe or save a separate recipe.'
              : 'Choose an ID to save this recipe.'
            : 'Try any recipe and adjust the brew. Changes stay in this session.'}
        </p>
        <label class="brew-field-label" hidden={!canSave}>
          New recipe ID
          <input
            id="brew-new-slug"
            class="brew-input"
            type="text"
            maxlength="80"
            placeholder="e.g. morning-bloom"
            bind:value={slug}
            disabled={!canSave}
          />
        </label>

        <div class="brew-actions" hidden={!canSave}>
          <button
            type="button"
            class="brew-primary"
            id="brew-save-new"
            disabled={!canSave || saveState.pending}
            onclick={() => save(true)}
          >
            Save new recipe
          </button>
          <button
            type="button"
            id="brew-save-revision"
            hidden={!canUpdate}
            disabled={!canSave || !canUpdate || saveState.pending}
            onclick={() => save(false)}
          >
            Save new version
          </button>
        </div>
        <p id="brew-save-status" role="status">
          {saveState.message}
          {#if saveState.saved}
            <a
              data-phx-link={localLibrary ? undefined : 'redirect'}
              data-phx-link-state={localLibrary ? undefined : 'push'}
              href={localLibrary
                ? '#recipes'
                : `/recipes/${encodeURIComponent(saveState.saved.recipe_slug)}?revision=${saveState.saved.revision}`}
            >
              View saved history ↗
            </a>
          {/if}
        </p>
      </section>
    </details>
  </div>
</form>
