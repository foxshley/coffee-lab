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
  import { grinderSettingUnit } from '../domain/equipment';
  import ModelSettings from './ModelSettings.svelte';
  import TemplatePicker from './TemplatePicker.svelte';
  import { scaleDraftPours, type EditorDraft } from '../state/editor';
  import { feedbackForDraft, type ValidationIssue } from '../state/validation-feedback';

  interface Props {
    draft: EditorDraft;
    fields: ModelFields;
    slug: string;
    dirty: boolean;
    recipe: Recipe;
    reference: Recipe;
    catalog: Catalog;
    canSave: boolean;
    localLibrary?: boolean;
    canUpdate?: boolean;
    hidden: boolean;
    saveState: SaveState;
    error: ValidationIssue | null;
    onError: (message: string) => void;
    onStart: () => void;
    onSave: (newSlug?: string) => void;
  }

  let {
    draft = $bindable(),
    fields = $bindable(),
    slug = $bindable(),
    dirty,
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
  let warning: HTMLElement;
  let startButton: HTMLButtonElement;
  let savePanel: HTMLDetailsElement;
  let feedback = $derived(feedbackForDraft(draft, fields, error));
  let repair = $derived(feedback?.kind === 'water-mismatch' ? feedback : null);
  let grindUnit = $derived(grinderSettingUnit(draft.grinder, draft.grindUnit));
  let compactGrindUnit = $derived(
    grindUnit === 'S5 Pro dial' ? 'dial' : grindUnit.length <= 6 ? grindUnit : ''
  );

  onMount(() => mountInspectorNavigation(form));

  $effect(() => {
    if (!saveState.saved || !savePanel?.open) return;

    const restoreFocus =
      savePanel.contains(document.activeElement) || document.activeElement === document.body;
    savePanel.open = false;
    // The compact inspector releases its modal background on closure.
    if (restoreFocus) void tick().then(() => savePanel?.querySelector('summary')?.focus());
  });

  async function focusWarning() {
    await tick();
    warning?.focus({ preventScroll: true });
  }

  // Native validity checks retain browser input constraints. Recipe-level
  // rules live in the typed editor and do not inspect DOM values.
  function validForm(): boolean {
    const name = form.querySelector<HTMLInputElement>('#brew_title');
    name?.setCustomValidity(draft.title.trim() ? '' : 'Enter a recipe name.');
    const invalid = form.querySelector<HTMLInputElement | HTMLSelectElement>(
      'input:invalid, select:invalid'
    );
    if (!invalid) return true;

    const details = invalid.closest('details');
    if (details) {
      // A model field can be inside an advanced section and its enclosing inspector.
      for (
        let panel: HTMLDetailsElement | null = details;
        panel;
        panel = panel.parentElement?.closest('details') ?? null
      ) {
        panel.open = true;
      }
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
    if (feedback) void focusWarning();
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
          aria-invalid={repair ? 'true' : undefined}
          aria-describedby={repair ? 'brew-error' : undefined}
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

    <label
      class="brew-measure"
      title={grindUnit ? `Grind setting · ${grindUnit}` : 'Edit grinder setting'}
    >
      <span class="brew-measure-value">
        <input
          id="brew_grind_setting"
          name="brew[grind_setting]"
          aria-label={grindUnit ? `Grind setting (${grindUnit})` : 'Grind setting'}
          type="text"
          inputmode="decimal"
          maxlength="40"
          placeholder="—"
          disabled={!draft.grinder.trim()}
          title={!draft.grinder.trim() ? 'Choose a grinder in Gear' : undefined}
          bind:value={draft.grindSetting}
        />
        {#if draft.grindSetting && compactGrindUnit}
          <span aria-hidden="true">{compactGrindUnit}</span>
        {/if}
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

  <div id="brew-validation" class="brew-validation" hidden={!feedback}>
    <div class="brew-validation-copy">
      <span class="brew-validation-icon" aria-hidden="true">!</span>
      <div
        id="brew-error"
        class="brew-validation-message"
        role="alert"
        aria-atomic="true"
        tabindex="-1"
        hidden={!feedback}
        bind:this={warning}
      >
        {#if feedback?.kind === 'water-mismatch'}
          <strong class="brew-validation-title">
            {feedback.difference} <span class="brew-validation-unit">g</span>
            {feedback.direction}
          </strong>
          <span class="brew-validation-detail">
            {feedback.scheduled} g scheduled · {feedback.target} g target
          </span>
          {#if !feedback.canScale}
            <span class="brew-validation-detail">
              Automatic scaling is unavailable for these amounts or timings.
            </span>
          {/if}
        {:else if feedback}
          <strong class="brew-validation-title">Check recipe</strong>
          <span class="brew-validation-detail">{feedback.message}</span>
        {/if}
      </div>
    </div>
    <div id="brew-water-actions" class="brew-validation-actions" hidden={!repair}>
      {#if repair?.canScale}
        <button
          id="brew-rescale-pours"
          class="brew-validation-primary"
          type="button"
          onclick={scalePours}
        >
          <span class="brew-validation-scale-label">
            Scale to <span class="brew-validation-amount">{repair.target}&nbsp;g</span>
          </span>
          <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none">
            <path
              d="M3 10h13m-5-5 5 5-5 5"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      {/if}
      <button
        id="brew-edit-pours"
        class={repair?.canScale ? 'brew-validation-secondary' : 'brew-validation-primary'}
        type="button"
        onclick={editPours}
      >
        Edit pours
      </button>
    </div>
  </div>

  <div class="brew-tool-rail">
    <TemplatePicker bind:draft bind:fields {reference} {dirty} />
    <EquipmentFields bind:draft {catalog} />
    <PourSettings bind:draft />
    <ModelSettings bind:fields {draft} />

    <details class="brew-details" id="brew-save-details" name="brew-tools" bind:this={savePanel}>
      <summary id="brew-save-summary">{canSave ? 'Save' : 'Preview'}</summary>

      <section class="brew-detail-body brew-inspector" aria-label="Save recipe">
        <InspectorHeading title={canSave ? 'Save recipe' : 'Preview'} />
        <div class="inspector-section save-fields">
          <label class="brew-field-label">
            Recipe name
            <input
              id="brew_title"
              class="brew-input"
              maxlength="120"
              bind:value={draft.title}
              required
            />
          </label>

          <div class="save-context">
            <p id="brew-current-revision" class="inspector-meta" hidden={!canSave || !canUpdate}>
              Editing revision {recipe.revision}
            </p>
            {#if canSave}
              <p id="brew-draft-note">
                {localLibrary
                  ? 'Recipes are stored on this device. Backups are available in the library.'
                  : 'Recipes are stored in your library.'}
              </p>
            {/if}
            <p id="brew-save-hint">
              {canSave
                ? canUpdate
                  ? 'Save changes as a new version. Previous versions are kept.'
                  : 'Name your recipe. A unique ID is assigned automatically.'
                : 'Preview this recipe and adjust the brew. Changes stay in this session.'}
            </p>
          </div>

          <details id="brew-save-advanced" hidden={!canSave}>
            <summary>Advanced recipe ID</summary>
            <label class="brew-field-label">
              New recipe ID (optional)
              <input
                id="brew-new-slug"
                class="brew-input"
                type="text"
                maxlength="80"
                placeholder="Automatic"
                bind:value={slug}
                disabled={!canSave}
              />
            </label>
            <p class="brew-help">
              Leave blank to generate an ID from the name. Existing IDs are never overwritten.
            </p>
          </details>

          <div class="brew-actions recipe-save-actions" hidden={!canSave}>
            <button
              type="button"
              class="brew-primary"
              id="brew-save-revision"
              hidden={!canUpdate}
              disabled={!canSave || !canUpdate || saveState.pending}
              onclick={() => save(false)}
            >
              Save changes
            </button>
            <button
              type="button"
              class={canUpdate ? undefined : 'brew-primary'}
              id="brew-save-new"
              disabled={!canSave || saveState.pending}
              onclick={() => save(true)}
            >
              {canUpdate ? 'Save as copy' : 'Save recipe'}
            </button>
          </div>
          <p id="brew-save-status" role="status">
            {saveState.saved ? '' : saveState.message}
          </p>
        </div>
      </section>
    </details>
  </div>
</form>

<style>
  .save-context {
    display: grid;
    gap: var(--brew-space-sm);
  }

  #brew-save-advanced {
    border: 1px solid var(--brew-line);
    border-radius: var(--brew-radius-field);
    padding-inline: var(--brew-space-sm);
  }

  #brew-save-advanced summary {
    display: list-item;
    align-content: center;
    padding-block: var(--brew-space-sm);
    cursor: pointer;
  }

  #brew-save-advanced[open] {
    padding-bottom: var(--brew-space-sm);
  }

  #brew-save-advanced[open] > .brew-field-label {
    margin-top: var(--brew-space-md);
  }

  #brew-save-advanced .brew-help {
    margin-top: var(--brew-space-sm);
  }
</style>
