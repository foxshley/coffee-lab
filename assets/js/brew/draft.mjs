import { EQUIPMENT_PRESETS, recommendedFilters } from './equipment.mjs';
import {
  FULL_RECIPE_TEMPLATES,
  POUR_TEMPLATES,
  recipeTemplate,
  templateSchedule,
  scalePourAmounts
} from './templates.mjs';

import { SCHEMA_VERSION, LIMITS, exactMassTotal, quantity, validateSchedule } from './contract.mjs';
import { createPourRow, setTimingMode, readPour } from './pour-row.mjs';

const MAX_POURS = 30;

const optionalText = (input) => input.value.trim() || null;
const readNumber = (input) => input.valueAsNumber;
const totalPourMass = (pours) => pours.reduce((sum, pour) => sum + pour.grams, 0);
const oneDecimal = (n) => (Math.round(n * 10) / 10).toString();
const formatMass = (n) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 }).format(n);

function mismatchMessage(schedule, water) {
  const grams = totalPourMass(schedule);
  if (
    !Number.isFinite(grams) ||
    !Number.isFinite(water) ||
    water < LIMITS.water_g[0] ||
    water > LIMITS.water_g[1]
  )
    return null;

  try {
    if (exactMassTotal(schedule, water)) return null;
  } catch (error) {
    return error.message;
  }

  return `Pours total ${formatMass(grams)} g; water target is ${formatMass(water)} g. Scale pours to match or edit them individually.`;
}

export function validatePourOrder(pours) {
  validateSchedule(pours);
}

export function mountDraft(root, signal, { showError, onUpdate }) {
  const $ = (selector) => root.querySelector(selector);
  const field = (name) => $(`#brew_${name}`);
  const form = $('#brew-setup');
  const pourList = $('#brew-pour-list');
  const equipmentDetails = $('#brew-draft-details');
  const addPourButton = $('#brew-add-pour');
  const pours = () => [...pourList.children].map(readPour);
  let baseline;
  let filterRecommendation = null;
  const template = $('#brew-template');
  const applyTemplate = $('#brew-apply-template');
  const templateStatus = $('#brew-template-status');
  const initialReference = JSON.parse(root.dataset.reference);

  function appendOption(select, value, label, unit) {
    const option = root.ownerDocument.createElement('option');
    option.value = value;
    option.textContent = label;
    if (unit) option.dataset.unit = unit;
    select.append(option);

    return option;
  }

  for (const [kind, presets] of Object.entries(EQUIPMENT_PRESETS)) {
    const select = form.querySelector(`[data-catalog-field="${kind}"]`);

    for (const { model, unit } of presets) {
      if (
        ![...select.options].some((option) => option.value.toLowerCase() === model.toLowerCase())
      ) {
        appendOption(select, model, model, unit);
      }
    }
  }

  for (const [groupLabel, entries] of [
    [
      'Complete recipes',
      [
        [
          'reference-recipe',
          `${initialReference.title} · ${initialReference.equipment.dripper.model} · ${initialReference.coffee_g} g / ${initialReference.water_g} g`
        ],
        ...FULL_RECIPE_TEMPLATES
      ]
    ],
    ['Pour patterns (keep current dose and water)', POUR_TEMPLATES]
  ]) {
    const group = root.ownerDocument.createElement('optgroup');
    group.label = groupLabel;
    for (const [key, label] of entries) appendOption(group, key, label);
    template.append(group);
  }

  function updateFilterRecommendations(dripper) {
    if (filterRecommendation === dripper) return;
    filterRecommendation = dripper;

    const recommended = new Set(recommendedFilters(dripper));
    const filterPreset = form.querySelector('[data-catalog-field="filter"]');

    for (const option of filterPreset.options) {
      if (option.value) {
        option.textContent = recommended.has(option.value)
          ? `${option.value} · suggested`
          : option.value;
      }
    }

    $('#brew-hardware-note').textContent =
      'Choose a supported brewer for its 3D shape and water model. Other equipment uses a general approximation.';
  }

  function update() {
    const schedule = pours();
    const grams = totalPourMass(schedule);
    const coffeeGrams = readNumber(field('coffee_g'));
    const waterGrams = readNumber(field('water_g'));
    $('#brew-ratio').textContent =
      coffeeGrams > 0 && waterGrams > 0 ? `1:${oneDecimal(waterGrams / coffeeGrams)}` : '—';
    $('#brew-pour-summary').textContent =
      `${schedule.length} ${schedule.length === 1 ? 'pour' : 'pours'} · ${Number.isFinite(grams) ? oneDecimal(grams) : '—'} g`;
    addPourButton.disabled = schedule.length >= MAX_POURS;
    [...pourList.children].forEach((row, index) => {
      row.querySelector('legend').textContent = `Pour ${index + 1}`;
      const remove = row.querySelector('[data-remove-pour]');
      remove.disabled = schedule.length <= 1;
      remove.setAttribute('aria-label', `Remove pour ${index + 1}`);
    });

    const brewer = optionalText(field('dripper_model'));
    const server = optionalText(field('server_model'));
    const filter = optionalText(field('filter_model'));
    const grinder = optionalText(field('grinder_model'));
    $('#brew-subtitle').textContent =
      [brewer, grinder].filter(Boolean).join(' · ') || 'Brewing studio';
    updateFilterRecommendations(brewer);

    const mismatch = mismatchMessage(schedule, waterGrams);
    showError(mismatch ?? '', { waterMismatch: Boolean(mismatch) });
    onUpdate?.({
      title: optionalText(field('title')),
      coffeeG: coffeeGrams,
      equipment: {
        dripper: brewer ? { model: brewer } : null,
        server: server ? { model: server } : null,
        filter: filter ? { model: filter } : null,
        grinder: grinder ? { model: grinder } : null
      }
    });
  }

  function loadFields(recipe) {
    field('title').value = recipe.title;
    field('bean').value = recipe.bean ?? '';
    field('target_min').value = recipe.target_drawdown_s?.min ?? '';
    field('target_max').value = recipe.target_drawdown_s?.max ?? '';
    field('coffee_g').value = recipe.coffee_g;
    field('water_g').value = recipe.water_g;
    field('temp_c').value = recipe.temp_c;
    field('grinder_model').value = recipe.equipment.grinder?.model ?? '';
    field('grind_setting').value = recipe.equipment.grinder?.setting ?? '';
    field('grind_unit').value = recipe.equipment.grinder?.unit ?? '';
    field('dripper_model').value = recipe.equipment.dripper.model;
    field('filter_model').value = recipe.equipment.filter?.model ?? '';
    field('server_model').value = recipe.equipment.server?.model ?? '';
    pourList.replaceChildren(...recipe.pours.map((pour) => createPourRow(root, pour)));
    update();
  }

  function load(recipe) {
    baseline = recipe;
    loadFields(recipe);
  }

  function validateForm() {
    const invalidControl = form.querySelector(
      'input:invalid:not([data-model-param]), select:invalid'
    );

    if (invalidControl) {
      const parentDetails = invalidControl?.closest('details');
      if (parentDetails) parentDetails.open = true;
      invalidControl.reportValidity?.();

      const label =
        invalidControl.getAttribute('aria-label') ||
        invalidControl.closest('label')?.textContent.trim() ||
        'Invalid recipe value';
      throw new Error(
        `${label}: ${invalidControl.validationMessage || 'Check the value before starting.'}`
      );
    }
  }

  function readEquipment() {
    const grinder = optionalText(field('grinder_model'));
    const setting = optionalText(field('grind_setting'));
    const unit = optionalText(field('grind_unit'));
    const dripper = optionalText(field('dripper_model'));
    const filter = optionalText(field('filter_model'));
    const server = optionalText(field('server_model'));

    if (!dripper) {
      equipmentDetails.open = true;
      field('dripper_model').focus();
      throw new Error('Enter the dripper model.');
    }

    if ((!grinder && (setting || unit)) || Boolean(setting) !== Boolean(unit)) {
      equipmentDetails.open = true;
      throw new Error(
        'Use a grinder model, setting and unit together, or leave the setting and unit blank.'
      );
    }

    if (
      setting !== null &&
      (!Number.isFinite(Number(setting)) || Number(setting) < 0 || Number(setting) > 10000)
    ) {
      field('grind_setting').focus();
      throw new Error('Grind setting must be a number between 0 and 10,000.');
    }

    if (setting !== null) quantity(Number(setting), 'grind_setting');

    return {
      grinder: grinder
        ? { model: grinder, setting: setting === null ? null : Number(setting), unit }
        : null,
      dripper: { model: dripper },
      filter: filter ? { model: filter } : null,
      ...(server ? { server: { model: server } } : {})
    };
  }

  function readDrawdownTarget() {
    const targetMin = field('target_min').value === '' ? null : readNumber(field('target_min'));
    const targetMax = field('target_max').value === '' ? null : readNumber(field('target_max'));

    if (
      (targetMin === null) !== (targetMax === null) ||
      (targetMin !== null && targetMin > targetMax)
    ) {
      equipmentDetails.open = true;
      throw new Error('Enter both target bounds in ascending order, or leave both blank.');
    }

    return targetMin === null ? null : { min: targetMin, max: targetMax };
  }

  /** Build and validate the wire-format recipe without modifying the saved revision. */
  function read() {
    validateForm();

    const schedule = pours();
    const water = readNumber(field('water_g'));
    const mismatch = mismatchMessage(schedule, water);

    if (mismatch) {
      const error = new Error(mismatch);
      error.name = 'WaterMismatchError';
      throw error;
    }

    validatePourOrder(schedule);
    for (const key of ['coffee_g', 'water_g', 'temp_c']) quantity(readNumber(field(key)), key);

    const equipment = readEquipment();

    const title = optionalText(field('title'));

    if (!title) {
      equipmentDetails.open = true;
      throw new Error('Enter a recipe title.');
    }

    const targetDrawdown = readDrawdownTarget();

    return {
      ...baseline,
      schema_version: SCHEMA_VERSION,
      title,
      bean: optionalText(field('bean')),
      target_drawdown_s: targetDrawdown,
      coffee_g: readNumber(field('coffee_g')),
      water_g: water,
      temp_c: readNumber(field('temp_c')),
      equipment,
      pours: schedule
    };
  }

  root.addEventListener(
    'change',
    (event) => {
      const preset = event.target;
      const kind = preset.dataset.catalogField;
      if (!kind || !preset.value) return;
      if (kind === 'bean') field('bean').value = preset.value;
      else {
        field(`${kind}_model`).value = preset.value;

        if (kind === 'grinder') {
          field('grind_setting').value = '';
          field('grind_unit').value = '';
          // Selecting a different grinder cannot carry the old numeric setting.
          const unit = preset.selectedOptions[0]?.dataset.unit;
          field('grind_unit').placeholder = unit || 'Setting unit';
        }
      }

      preset.value = '';
      update();
    },
    { signal }
  );

  template.addEventListener(
    'change',
    () => {
      applyTemplate.disabled = !template.value || !baseline;
    },
    { signal }
  );

  applyTemplate.addEventListener(
    'click',
    () => {
      if (!baseline || !template.value) return;
      try {
        const starter =
          template.value === 'reference-recipe' ? initialReference : recipeTemplate(template.value);

        if (starter) {
          loadFields(starter);
        } else {
          const replacement = templateSchedule(template.value, readNumber(field('water_g')));
          pourList.replaceChildren(...replacement.map((pour) => createPourRow(root, pour)));
          field('target_min').value = '';
          field('target_max').value = '';
          update();
        }

        templateStatus.textContent = starter
          ? 'Complete recipe loaded. Adjust the grind setting and equipment for your beans.'
          : 'Pour pattern applied; dose and water unchanged.';
      } catch (error) {
        templateStatus.textContent = error.message;
      }
    },
    { signal }
  );

  $('#brew-edit-pours').addEventListener(
    'click',
    () => {
      equipmentDetails.open = true;
      const firstAmount = pourList.querySelector('[data-pour="grams"]');
      firstAmount?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      firstAmount?.focus({ preventScroll: true });
    },
    { signal }
  );

  $('#brew-rescale-pours').addEventListener(
    'click',
    () => {
      try {
        const scaled = scalePourAmounts(pours(), readNumber(field('water_g')));
        [...pourList.children].forEach((row, index) => {
          row.querySelector('[data-pour="grams"]').value = scaled[index];
        });
        // This is an explicit grams-only edit; rate/duration/start are unchanged.
        update();

        try {
          validatePourOrder(pours());
        } catch (error) {
          showError(error.message, { focus: true });
          return;
        }

        $('#brew-start').focus({ preventScroll: true });
      } catch (error) {
        showError(error.message, { waterMismatch: true, focus: true });
      }
    },
    { signal }
  );

  addPourButton.addEventListener(
    'click',
    () => {
      const schedule = pours();
      const last = schedule.at(-1);
      const missing = readNumber(field('water_g')) - totalPourMass(schedule);
      const duration = last.duration_s ?? (last.rate_g_s != null ? last.grams / last.rate_g_s : 0);
      const start = Number.isFinite(last.start_s)
        ? Math.ceil(last.start_s + Math.max(15, duration))
        : null;
      const row = createPourRow(root, {
        start_s: start,
        grams: missing >= 0.000001 ? Number(missing.toFixed(6)) : null
      });
      pourList.append(row);
      row.querySelector('[data-pour="grams"]').focus();
      update();
    },
    { signal }
  );

  pourList.addEventListener(
    'click',
    (event) => {
      const remove = event.target.closest('[data-remove-pour]');
      if (!remove || remove.disabled) return;
      const row = remove.closest('.brew-pour-row');
      const adjacent = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      update();
      (adjacent?.querySelector('[data-pour="start"]') ?? addPourButton).focus();
    },
    { signal }
  );

  form.addEventListener(
    'input',
    (event) => {
      if (event.target.matches('[data-pour="timing"]')) {
        setTimingMode(event.target.closest('.brew-pour-row'), true);
      }

      update();
    },
    { signal }
  );

  return { form, load, read };
}
