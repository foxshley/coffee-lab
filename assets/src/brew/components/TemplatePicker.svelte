<script lang="ts">
  import { tick } from 'svelte';
  import InspectorHeading from './InspectorHeading.svelte';
  import type { Recipe } from '../domain/recipe';
  import { POUR_TEMPLATES, templateSchedule } from '../domain/templates';
  import { draftFingerprint } from '../state/draft-fingerprint';
  import type { EditorDraft } from '../state/editor';
  import type { ModelFields } from '../state/model-settings';
  import { completeTemplateChoices, planTemplate } from '../state/template-plan';

  let {
    draft = $bindable(),
    fields = $bindable(),
    reference,
    dirty
  }: {
    draft: EditorDraft;
    fields: ModelFields;
    reference: Recipe;
    dirty: boolean;
  } = $props();

  let template = $state('');
  let status = $state('');
  let confirming = $state(false);
  let cancelButton = $state<HTMLButtonElement>();
  let applyButton = $state<HTMLButtonElement>();

  const completeRecipes = $derived(completeTemplateChoices(reference));
  const selected = $derived(completeRecipes.find(({ key }) => key === template));
  const pattern = $derived(POUR_TEMPLATES.find(([key]) => key === template));

  function ratio(dose: number | null, water: number | null) {
    return dose && water && dose > 0 && water > 0 ? `1:${Number((water / dose).toFixed(1))}` : '—';
  }

  function patternPreview(key: string, water: number | null) {
    try {
      return templateSchedule(key, water ?? NaN);
    } catch {
      return null;
    }
  }

  function select(key: string) {
    template = key;
    confirming = false;
    status = '';
  }

  async function cancel() {
    confirming = false;
    await tick();
    applyButton?.focus();
  }

  function apply(confirmed = false) {
    try {
      const plan = planTemplate(template, draft, fields, reference);
      if (draftFingerprint(plan.draft, plan.fields) === draftFingerprint(draft, fields)) {
        confirming = false;
        status = 'This template is already applied.';
        return;
      }

      if (dirty && !confirmed) {
        confirming = true;
        void tick().then(() => cancelButton?.focus());
        return;
      }

      // Do not replace the saved revision identity or the editor's clean baseline.
      draft = plan.draft;
      fields = plan.fields;
      confirming = false;
      status =
        plan.kind === 'complete'
          ? 'Recipe and model settings loaded. Adjust for your beans.'
          : 'Pour pattern loaded. Batch size, equipment and model settings are unchanged.';
      void tick().then(() => applyButton?.focus());
    } catch (error) {
      confirming = false;
      status = error instanceof Error ? error.message : 'Could not apply the template.';
    }
  }
</script>

{#snippet selection()}
  <div class="template-selection">
    <h3 class="inspector-value">{selected?.recipe.title ?? pattern?.[1]}</h3>
    <p>
      {selected
        ? 'This loads the complete recipe, including its model assumptions.'
        : 'This replaces the current pour schedule and expected brew time only.'}
    </p>

    {#if confirming}
      <p id="brew-template-warning" role="status">
        Unsaved edits in these fields will be replaced. Saved recipes are not changed.
      </p>
      <div class="brew-actions">
        <button type="button" id="brew-cancel-template" bind:this={cancelButton} onclick={cancel}>
          Keep edits
        </button>
        <button
          type="button"
          class="brew-primary"
          id="brew-confirm-template"
          onclick={() => apply(true)}
        >
          Replace edits
        </button>
      </div>
    {:else}
      <button
        type="button"
        id="brew-apply-template"
        class="brew-primary"
        bind:this={applyButton}
        onclick={() => apply()}
      >
        Apply template
      </button>
    {/if}
  </div>
{/snippet}

<details id="brew-templates" class="brew-details" name="brew-tools">
  <summary>Templates</summary>

  <section class="brew-detail-body brew-inspector" aria-label="Templates">
    <InspectorHeading
      title="Templates"
      description="Start from a recipe or try a different pour pattern."
    />

    <div class="template-group" role="group" aria-label="Complete recipes">
      <h3>Complete recipes</h3>
      <p class="brew-help inspector-note">Replace dose, equipment, pours and model settings.</p>
      {#each completeRecipes as { key, recipe } (key)}
        <button
          type="button"
          class="template-card"
          data-template={key}
          aria-pressed={template === key}
          onclick={() => select(key)}
        >
          <strong class="inspector-value">
            {recipe.title}{key === 'reference-recipe' ? ' · Reference' : ''}
          </strong>
          <span class="inspector-meta">
            {recipe.equipment.dripper.model} · {recipe.pours.length} pours
          </span>
          <span class="template-facts">
            <span class="inspector-reading">{recipe.coffee_g}</span>
            <span class="inspector-unit">g /</span>
            <span class="inspector-reading">{recipe.water_g}</span>
            <span class="inspector-unit">g ·</span>
            <span class="inspector-reading">{ratio(recipe.coffee_g, recipe.water_g)}</span>
            <span class="inspector-unit">·</span>
            <span class="inspector-reading">{recipe.temp_c}</span>
            <span class="inspector-unit">°C</span>
          </span>
        </button>
        {#if template === key}
          {@render selection()}
        {/if}
      {/each}
    </div>

    <div class="template-group" role="group" aria-label="Pour patterns">
      <h3>Pour patterns</h3>
      <p class="brew-help inspector-note">
        Keep the batch size, equipment and model. Replace pours and clear the expected brew time.
      </p>
      {#each POUR_TEMPLATES as [key, label] (key)}
        {const preview = $derived(patternPreview(key, draft.water))}
        <button
          type="button"
          class="template-card"
          data-template={key}
          aria-pressed={template === key}
          onclick={() => select(key)}
        >
          <strong class="inspector-value">{label}</strong>
          <span class="inspector-meta">
            {draft.dripper} · {key === 'single-pour' ? 1 : 3} pours
          </span>
          <span class="template-facts">
            <span class="inspector-reading">{draft.coffee ?? '—'}</span>
            <span class="inspector-unit">g /</span>
            <span class="inspector-reading">{draft.water ?? '—'}</span>
            <span class="inspector-unit">g ·</span>
            <span class="inspector-reading">{ratio(draft.coffee, draft.water)}</span>
          </span>
          {#if preview}
            <span class="template-facts">
              {#each preview as pour, index}
                {#if index > 0}<span class="inspector-unit"> / </span>{/if}
                <span class="inspector-reading">{pour.start_s}</span><span class="inspector-unit">
                  s ·
                </span>
                <span class="inspector-reading">{pour.grams}</span><span class="inspector-unit">
                  g
                </span>
              {/each}
            </span>
          {:else}
            <span class="inspector-copy">Enter a valid water target to preview the pours.</span>
          {/if}
        </button>
        {#if template === key}
          {@render selection()}
        {/if}
      {/each}
    </div>

    <p id="brew-template-status" role="status">{status}</p>
    <p class="brew-help">Templates are starting points, not measured brews.</p>
  </section>
</details>

<style>
  .template-group {
    display: grid;
    gap: var(--brew-space-sm);
    margin-bottom: var(--brew-space-2xl);
  }

  .template-card {
    display: grid;
    justify-items: start;
    gap: var(--brew-space-xs);
    padding: var(--brew-space-sm);
    text-align: left;
    border: 1px solid var(--brew-line);
    border-radius: var(--brew-radius-panel);
    background: var(--brew-card);
    color: var(--brew-soft);
  }

  .template-card[aria-pressed='true'] {
    border-color: var(--brew-ink);
    box-shadow: inset 0 0 0 1px var(--brew-ink);
  }

  .template-facts {
    overflow-wrap: anywhere;
  }

  .template-selection {
    display: grid;
    gap: var(--brew-space-sm);
    padding: var(--brew-space-sm);
    border: 1px solid var(--brew-line-strong);
    border-radius: var(--brew-radius-panel);
  }

  .template-selection p,
  .template-group p {
    margin: 0;
  }

  .template-group > .brew-help {
    margin-bottom: var(--brew-space-xs);
  }
</style>
