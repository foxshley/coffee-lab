import { EQUIPMENT_PRESETS, recommendedFilters } from './equipment.mjs';
import {
  FULL_RECIPE_TEMPLATES,
  POUR_TEMPLATES,
  recipeTemplate,
  templateSchedule,
  scalePourAmounts
} from './templates.mjs';

import { SCHEMA_VERSION, LIMITS, exactMassTotal, quantity, validateSchedule } from './contract.mjs';

const MAX_POURS = 30;

const FLOW_FACTORS = Object.freeze([
  ['none', 'None'],
  ['minimal', 'Minimal'],
  ['swirl', 'Swirl'],
  ['stir', 'Stir']
]);

const optionalText = (input) => input.value.trim() || null;
const number = (input) => input.valueAsNumber;
const total = (pours) => pours.reduce((sum, pour) => sum + pour.grams, 0);
const oneDecimal = (n) => (Math.round(n * 10) / 10).toString();
const formatMass = (n) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 }).format(n);
function mismatchMessage(schedule, water) {
  const grams = total(schedule);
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

function createPourRow(root, data) {
  const row = root.ownerDocument.createElement('fieldset');
  row.className = 'brew-pour-row';
  row.innerHTML = `
    <legend></legend>
    <div class="brew-pour-fields">
      <label class="brew-field-label">Start (s)
        <input class="brew-input" data-pour="start" type="number" min="0" max="3600" step="0.000001" required>
      </label>
      <label class="brew-field-label">Amount (g)
        <input class="brew-input" data-pour="grams" type="number" min="0.000001" max="5000" step="0.000001" required>
      </label>
      <label class="brew-field-label">Timing
        <select class="brew-input" data-pour="timing">
          <option value="unknown">Unspecified</option>
          <option value="duration">Duration</option>
          <option value="rate">Rate</option>
        </select>
      </label>
      <label class="brew-field-label">
        <span data-pour-unit>Value</span>
        <input class="brew-input" data-pour="value" type="number" min="0.000001" max="3600" step="0.000001">
      </label>
      <label class="brew-field-label">Agitation
        <select class="brew-input" data-pour="agitation"><option value="">Unknown</option></select>
      </label>
      <button class="brew-remove" data-remove-pour type="button">×</button>
    </div>`;
  const input = (key) => row.querySelector(`[data-pour="${key}"]`);

  for (const [value, label] of FLOW_FACTORS) {
    const option = root.ownerDocument.createElement('option');
    option.value = value;
    option.textContent = label;
    input('agitation').append(option);
  }
  const timing = data.duration_s != null ? 'duration' : data.rate_g_s != null ? 'rate' : 'unknown';
  input('start').value = data.start_s ?? '';
  input('grams').value = data.grams ?? '';
  input('timing').value = timing;
  input('value').value = data.duration_s ?? data.rate_g_s ?? '';
  input('agitation').value = data.agitation ?? '';
  if (data.duration_s != null && data.rate_g_s != null) {
    row.dataset.recordedTiming = JSON.stringify({
      duration_s: data.duration_s,
      rate_g_s: data.rate_g_s,
      grams: data.grams
    });
  }
  setTimingMode(row);
  return row;
}

function setTimingMode(row, clear = false) {
  const mode = row.querySelector('[data-pour="timing"]').value;
  const value = row.querySelector('[data-pour="value"]');
  value.disabled = mode === 'unknown';
  value.required = mode !== 'unknown';
  value.max = mode === 'rate' ? '500' : '3600';
  row.querySelector('[data-pour-unit]').textContent =
    mode === 'duration' ? 'Duration (s)' : mode === 'rate' ? 'Rate (g/s)' : 'Value';
  if (clear) {
    value.value = '';
    delete row.dataset.recordedTiming;
  }
}

function readPour(row) {
  const input = (key) => row.querySelector(`[data-pour="${key}"]`);
  const timing = input('timing').value;
  return {
    start_s: number(input('start')),
    grams: number(input('grams')),
    duration_s: timing === 'duration' ? number(input('value')) : null,
    rate_g_s: timing === 'rate' ? number(input('value')) : preservedRate(row, timing, input),
    agitation: input('agitation').value || null
  };
}

function preservedRate(row, timing, input) {
  if (timing !== 'duration' || !row.dataset.recordedTiming) return null;
  const original = JSON.parse(row.dataset.recordedTiming);
  return Number(original.duration_s) === number(input('value')) &&
    Number(original.grams) === number(input('grams'))
    ? Number(original.rate_g_s)
    : null;
}

export function validatePourOrder(pours) {
  validateSchedule(pours);
}

export function mountDraft(root, signal, { showError, onUpdate }) {
  const $ = (selector) => root.querySelector(selector);
  const field = (name) => $(`#brew_${name}`);
  const form = $('#brew-setup');
  const list = $('#brew-pour-list');
  const details = $('#brew-draft-details');
  const add = $('#brew-add-pour');
  const pours = () => [...list.children].map(readPour);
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
      'Recognized presets change the model; custom names are saved with generic preview geometry and assumptions.';
  }

  function update() {
    const schedule = pours();
    const grams = total(schedule);
    const coffeeGrams = number(field('coffee_g'));
    const waterGrams = number(field('water_g'));
    $('#brew-ratio').textContent =
      coffeeGrams > 0 && waterGrams > 0 ? `1:${oneDecimal(waterGrams / coffeeGrams)}` : '—';
    $('#brew-pour-summary').textContent =
      `${schedule.length} ${schedule.length === 1 ? 'pour' : 'pours'} · ${Number.isFinite(grams) ? oneDecimal(grams) : '—'} g`;
    add.disabled = schedule.length >= MAX_POURS;
    [...list.children].forEach((row, index) => {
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
    list.replaceChildren(...recipe.pours.map((pour) => createPourRow(root, pour)));
    update();
  }

  function load(recipe) {
    baseline = recipe;
    loadFields(recipe);
  }

  function read() {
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

    const schedule = pours();
    const water = number(field('water_g'));
    const mismatch = mismatchMessage(schedule, water);
    if (mismatch) {
      const error = new Error(mismatch);
      error.name = 'WaterMismatchError';
      throw error;
    }
    validatePourOrder(schedule);
    for (const key of ['coffee_g', 'water_g', 'temp_c']) quantity(number(field(key)), key);

    const grinder = optionalText(field('grinder_model'));
    const setting = optionalText(field('grind_setting'));
    const unit = optionalText(field('grind_unit'));
    const dripper = optionalText(field('dripper_model'));
    const filter = optionalText(field('filter_model'));
    const server = optionalText(field('server_model'));
    if (!dripper) {
      details.open = true;
      field('dripper_model').focus();
      throw new Error('Enter the dripper model.');
    }
    if ((!grinder && (setting || unit)) || Boolean(setting) !== Boolean(unit)) {
      details.open = true;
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
    const title = optionalText(field('title'));
    if (!title) {
      details.open = true;
      throw new Error('Enter a recipe title.');
    }
    const targetMin = field('target_min').value === '' ? null : number(field('target_min'));
    const targetMax = field('target_max').value === '' ? null : number(field('target_max'));
    if (
      (targetMin === null) !== (targetMax === null) ||
      (targetMin !== null && targetMin > targetMax)
    ) {
      details.open = true;
      throw new Error('Enter both target bounds in ascending order, or leave both blank.');
    }

    return {
      ...baseline,
      schema_version: SCHEMA_VERSION,
      title,
      bean: optionalText(field('bean')),
      target_drawdown_s: targetMin === null ? null : { min: targetMin, max: targetMax },
      coffee_g: number(field('coffee_g')),
      water_g: water,
      temp_c: number(field('temp_c')),
      equipment: {
        grinder: grinder
          ? { model: grinder, setting: setting === null ? null : Number(setting), unit }
          : null,
        dripper: { model: dripper },
        filter: filter ? { model: filter } : null,
        ...(server ? { server: { model: server } } : {})
      },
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
          const replacement = templateSchedule(template.value, number(field('water_g')));
          list.replaceChildren(...replacement.map((pour) => createPourRow(root, pour)));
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
      details.open = true;
      const firstAmount = list.querySelector('[data-pour="grams"]');
      firstAmount?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      firstAmount?.focus({ preventScroll: true });
    },
    { signal }
  );

  $('#brew-rescale-pours').addEventListener(
    'click',
    () => {
      try {
        const scaled = scalePourAmounts(pours(), number(field('water_g')));
        [...list.children].forEach((row, index) => {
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

  add.addEventListener(
    'click',
    () => {
      const schedule = pours();
      const last = schedule.at(-1);
      const missing = number(field('water_g')) - total(schedule);
      const duration = last.duration_s ?? (last.rate_g_s != null ? last.grams / last.rate_g_s : 0);
      const start = Number.isFinite(last.start_s)
        ? Math.ceil(last.start_s + Math.max(15, duration))
        : null;
      const row = createPourRow(root, {
        start_s: start,
        grams: missing >= 0.000001 ? Number(missing.toFixed(6)) : null
      });
      list.append(row);
      row.querySelector('[data-pour="grams"]').focus();
      update();
    },
    { signal }
  );

  list.addEventListener(
    'click',
    (event) => {
      const remove = event.target.closest('[data-remove-pour]');
      if (!remove || remove.disabled) return;
      const row = remove.closest('.brew-pour-row');
      const adjacent = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      update();
      (adjacent?.querySelector('[data-pour="start"]') ?? add).focus();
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
