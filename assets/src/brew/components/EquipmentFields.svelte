<script lang="ts">
  import {
    dripperProfileName,
    filterCompatibility,
    grinderSettingUnit,
    knownPreset
  } from '../domain/equipment';
  import {
    beanOptions,
    catalogKinds,
    equipmentOptions,
    type Catalog,
    type CatalogKind,
    type PickerOption
  } from '../domain/catalog';
  import type { EditorDraft } from '../state/editor';
  import InspectorHeading from './InspectorHeading.svelte';
  import EquipmentPicker from './EquipmentPicker.svelte';

  let { draft = $bindable(), catalog }: { draft: EditorDraft; catalog: Catalog } = $props();

  const displayNames = {
    grinder: 'Grinder',
    dripper: 'Dripper',
    filter: 'Filter',
    server: 'Server'
  };

  let clearedGrinder = $state<string | null>(null);
  let grinderProfile = $derived(knownPreset('grinder', draft.grinder));
  let unit = $derived(grinderSettingUnit(draft.grinder, draft.grindUnit));
  let unitConflict = $derived(
    grinderProfile?.unit && draft.grindUnit.trim() && draft.grindUnit.trim() !== grinderProfile.unit
  );
  let dripperProfile = $derived(dripperProfileName(draft.dripper));
  let filterFit = $derived(filterCompatibility(draft.dripper, draft.filter));

  function chooseGear(kind: CatalogKind, option: PickerOption | null) {
    const model = option?.model ?? '';

    if (kind === 'grinder') {
      const previous = knownPreset('grinder', draft.grinder);
      const next = knownPreset('grinder', model);
      const sameModel = draft.grinder === model || (previous && next && previous.id === next.id);

      if (!sameModel) {
        // A reading from one grinder is not transferable to another. Catalog
        // units are defaults for custom gear, not measurements.
        clearedGrinder = draft.grindSetting.trim() ? model : null;
        draft.grindSetting = '';
        draft.grindUnit = next ? '' : (option?.unit ?? '');
      }
    }

    draft[kind] = model;
  }

  function resetGrindUnit() {
    // Changing a conflicted historical unit would relabel the saved setting.
    // Clear that setting and let the user enter a new one in the correct unit.
    draft.grindSetting = '';
    draft.grindUnit = '';
  }
</script>

<details id="brew-draft-details" class="brew-details" name="brew-tools">
  <summary aria-label="Equipment">
    <span class="gear-label-wide">Equipment</span><span class="gear-label-narrow">Gear</span>
  </summary>

  <section class="brew-detail-body brew-inspector" aria-label="Equipment and beans">
    <InspectorHeading title="Equipment" description="Choose the gear and beans for this brew." />

    <div class="inspector-section gear-fields">
      {#each catalogKinds as kind}
        <EquipmentPicker
          {kind}
          label={displayNames[kind]}
          selected={draft[kind]}
          options={equipmentOptions(kind, catalog[kind])}
          optional={kind !== 'dripper'}
          compatibility={kind === 'filter'
            ? (model) => filterCompatibility(draft.dripper, model)
            : undefined}
          onSelect={(option) => chooseGear(kind, option)}
        />
        {#if kind === 'grinder' && clearedGrinder === draft.grinder && !draft.grindSetting}
          <p class="brew-help profile-note" role="status">
            {draft.grinder
              ? 'Previous grind reading cleared. Enter a reading for this grinder if needed.'
              : 'Previous grind reading cleared. Choose a grinder to record a new setting.'}
          </p>
        {/if}
        {#if kind === 'grinder' && draft.grinder}
          {#if grinderProfile}
            <p class="inspector-meta grinder-unit">
              Grind scale: <span class="inspector-unit">{unit}</span>
            </p>
            {#if unitConflict}
              <div class="equipment-warning" role="status">
                <p>
                  This recipe records {unit}. The {grinderProfile.model} profile uses
                  {grinderProfile.unit}. The saved reading is unchanged.
                </p>
                <button type="button" onclick={resetGrindUnit}>
                  Use profile unit and clear reading
                </button>
              </div>
            {/if}
          {:else}
            <label class="brew-field-label">
              Grind setting unit
              <input
                id="brew_grind_unit"
                class="brew-input"
                maxlength="40"
                placeholder="e.g. clicks, dial marks"
                bind:value={draft.grindUnit}
              />
              <small class="brew-help">Only needed when entering a grind reading.</small>
            </label>
          {/if}
        {:else if kind === 'dripper' && draft.dripper}
          <p class="brew-help profile-note inspector-note">
            {dripperProfile
              ? `${dripperProfile} family · illustrative geometry and water model`
              : 'Generic brewer approximation. Adjust water assumptions in Model.'}
          </p>
        {:else if kind === 'filter' && draft.filter}
          {#if filterFit === 'different-shape'}
            <p class="equipment-warning" role="status">
              This paper has a different shape from the suggested filter. Check that it fits your
              dripper. You can still use it.
            </p>
          {:else if !knownPreset('filter', draft.filter)}
            <p class="brew-help profile-note inspector-note">
              No named resistance profile. Adjust water assumptions in Model if needed.
            </p>
          {/if}
        {/if}
      {/each}
      <EquipmentPicker
        kind="bean"
        label="Coffee bean"
        selected={draft.bean}
        options={beanOptions(catalog.beans)}
        optional
        onSelect={(option) => (draft.bean = option?.model ?? '')}
      />
      <p class="brew-help" id="brew-hardware-note">
        Gear profiles are illustrative, not measured calibration. A grinder reading does not
        determine particle size. Use Model to adjust the water assumptions.
      </p>
    </div>
  </section>
</details>

<style>
  .gear-fields {
    gap: var(--brew-space-lg);
  }

  .grinder-unit,
  .profile-note {
    margin-top: calc(-1 * var(--brew-space-sm));
  }

  .equipment-warning {
    display: grid;
    gap: var(--brew-space-sm);
    border-left: 2px solid var(--brew-active-line);
    background: var(--brew-highlight);
    border-radius: var(--brew-radius-field);
    padding: var(--brew-space-sm);
  }

  .equipment-warning p {
    margin: 0;
  }
</style>
