<script lang="ts">
  import InspectorHeading from './InspectorHeading.svelte';
  import type { Recipe } from '../domain/recipe';
  import { FULL_RECIPE_TEMPLATES, POUR_TEMPLATES, recipeTemplate } from '../domain/templates';
  import { applyPourPattern, editableRecipe, type EditorDraft } from '../state/editor';

  let { draft = $bindable(), reference }: { draft: EditorDraft; reference: Recipe } = $props();
  let template = $state('');
  let status = $state('');

  function apply() {
    try {
      const starter = template === 'reference-recipe' ? reference : recipeTemplate(template);

      if (starter) {
        draft = editableRecipe(starter);
        status = 'Complete recipe loaded. Adjust the grind setting and equipment for your beans.';
      } else {
        applyPourPattern(draft, template);
        status = 'Pour pattern applied; dose and water unchanged.';
      }
    } catch (error) {
      status = error instanceof Error ? error.message : 'Could not apply the template.';
    }
  }
</script>

<details id="brew-templates" class="brew-details" name="brew-tools">
  <summary>Templates</summary>

  <section class="brew-detail-body brew-inspector" aria-label="Templates">
    <InspectorHeading
      title="Templates"
      description="Start from a complete recipe or a pour pattern."
    />
    <div class="brew-actions">
      <label class="brew-field-label">
        Starting point
        <select id="brew-template" class="brew-input" bind:value={template}>
          <option value="">Choose template</option>
          <optgroup label="Complete recipes">
            <option value="reference-recipe">
              {reference.title} · {reference.equipment.dripper.model} · {reference.coffee_g} g / {reference.water_g}
              g
            </option>
            {#each FULL_RECIPE_TEMPLATES as [key, label]}
              <option value={key}>{label}</option>
            {/each}
          </optgroup>
          <optgroup label="Pour patterns (keep current dose and water)">
            {#each POUR_TEMPLATES as [key, label]}
              <option value={key}>{label}</option>
            {/each}
          </optgroup>
        </select>
      </label>

      <button type="button" id="brew-apply-template" disabled={!template} onclick={apply}>
        Apply template
      </button>
    </div>

    <p class="brew-help">
      Choose a complete recipe or apply a pour pattern to your current dose and water. Adjust the
      grind to suit your beans. These are recipe guides, not measured brews.
    </p>
    <p id="brew-template-status" role="status">{status}</p>
  </section>
</details>
