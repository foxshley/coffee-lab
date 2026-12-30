import { compareWaterObservation } from './calibration.mjs';

const MAX_POURS = 30;
const AGITATIONS = new Set(['', 'none', 'minimal', 'swirl', 'stir']);

function number(raw, label, { zero = false, optional = false } = {}) {
  if (raw.trim() === '' && optional) return null;

  const value = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(value) || (zero ? value < 0 : value <= 0)) {
    throw new RangeError(
      `${label}: enter an actual measured ${zero ? 'nonnegative' : 'positive'} value.`
    );
  }
  return value;
}

/** Parse only measurements entered by the user, never values from a planned recipe. */
export function parseMeasuredBrew({ dose, pours, surfaceClear, beverage, beverageAt }) {
  const coffee_g = number(dose, 'Actual coffee dose');
  if (coffee_g > 1000) throw new RangeError('Actual coffee dose must not exceed 1,000 g.');
  if (!pours.length || pours.length > MAX_POURS) {
    throw new RangeError('Enter 1–30 actual pours.');
  }

  const measuredPours = pours.map((pour, index) => {
    const label = `Pour ${index + 1}`;
    if (!AGITATIONS.has(pour.agitation)) throw new RangeError(`${label}: invalid agitation.`);
    return {
      start_s: number(pour.start, `${label} start`, { zero: true }),
      duration_s: number(pour.duration, `${label} duration`),
      grams: number(pour.mass, `${label} mass`),
      agitation: pour.agitation || null
    };
  });
  const total = measuredPours.reduce((sum, pour) => sum + pour.grams, 0);
  if (total > 5000) throw new RangeError('Total actual pour mass must not exceed 5,000 g.');

  const optional = { zero: true, optional: true };
  const surface_clear_s = number(surfaceClear, 'Observed surface-clear time', optional);
  const beverage_g = number(beverage, 'Observed beverage mass', optional);
  const beverage_at_s = number(beverageAt, 'Beverage measurement time', optional);
  if ((beverage_g === null) !== (beverage_at_s === null)) {
    throw new RangeError('Enter both beverage mass and its measurement time.');
  }
  if (surface_clear_s === null && beverage_g === null) {
    throw new RangeError(
      'Enter at least one observed outcome: surface-clear time or beverage mass and time.'
    );
  }
  return {
    coffee_g,
    observations: { pours: measuredPours, surface_clear_s, beverage_g, beverage_at_s }
  };
}

export function compareMeasuredBrew(recipe, overrides, inputs) {
  const { coffee_g, observations } = parseMeasuredBrew(inputs);
  return compareWaterObservation({ ...recipe, coffee_g }, observations, overrides);
}

const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const signed = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero'
});

export function comparisonLines(report) {
  const lines = [
    `Measured water: ${decimal.format(report.measured_water_g)} g (planned: ${decimal.format(report.target_water_g)} g).`
  ];
  const clear = report.surface_clear_s;

  if (clear) {
    lines.push(
      clear.modeled === null
        ? `Surface clear: observed ${decimal.format(clear.observed)} s. Modeled time unavailable (model tail cap reached).`
        : `Surface clear: observed ${decimal.format(clear.observed)} s · modeled ${decimal.format(clear.modeled)} s · modeled − observed ${signed.format(clear.residual)} s.`
    );
  }

  const beverage = report.beverage_g;

  if (beverage) {
    lines.push(
      `At ${decimal.format(beverage.at_s)} s: observed beverage ${decimal.format(beverage.observed)} g · modeled drained water ${decimal.format(beverage.modeled)} g · approximate modeled − observed ${signed.format(beverage.residual)} g.`
    );
  }

  return lines;
}

/** Mount a local measurement form separate from the draft and replay controls. */
export function mountCalibrationPanel(root, signal) {
  const form = root.querySelector('#brew-measured-form');
  const rows = root.querySelector('#brew-measured-pours');
  const template = root.querySelector('#brew-measured-template');
  const add = root.querySelector('#brew-measured-add');
  const status = root.querySelector('#brew-measured-status');
  const result = root.querySelector('#brew-measured-result');
  let replay = null;

  function clearResult(message = '') {
    result.replaceChildren();
    status.textContent = message;
  }

  function labelRows() {
    const fields = [...rows.children];
    fields.forEach((row, index) => {
      row.querySelector('legend').textContent = `Actual pour ${index + 1}`;
      const remove = row.querySelector('[data-measured-remove]');
      remove.disabled = fields.length === 1;
      remove.setAttribute('aria-label', `Remove actual pour ${index + 1}`);
    });
    add.disabled = fields.length >= MAX_POURS;
  }

  function addPour(focus = false) {
    if (rows.children.length >= MAX_POURS) return;
    const row = template.content.firstElementChild.cloneNode(true);
    rows.append(row);
    labelRows();
    if (focus) row.querySelector('input').focus();
  }

  function readInputs() {
    const read = (key, container = form) => {
      const field = container.querySelector(`[data-measured="${key}"]`);
      if (field.validity.badInput) {
        throw new RangeError(`${field.closest('label').textContent.trim()}: enter a valid number.`);
      }
      return field.value;
    };
    return {
      dose: read('dose'),
      surfaceClear: read('surface-clear'),
      beverage: read('beverage'),
      beverageAt: read('beverage-at'),
      pours: [...rows.children].map((row) => ({
        start: read('start', row),
        duration: read('duration', row),
        mass: read('mass', row),
        agitation: read('agitation', row)
      }))
    };
  }

  function invalidateOnEdit() {
    if (result.children.length || status.textContent)
      clearResult('Measurements changed. Compare again.');
  }

  form.addEventListener('input', invalidateOnEdit, { signal });
  form.addEventListener('change', invalidateOnEdit, { signal });
  form.addEventListener(
    'submit',
    (event) => {
      event.preventDefault();
      if (!replay) return;

      try {
        const report = compareMeasuredBrew(replay.recipe, replay.overrides, readInputs());
        clearResult('Comparison complete. No recipe or model settings were changed.');

        for (const line of comparisonLines(report)) {
          const paragraph = document.createElement('p');
          paragraph.textContent = line;
          result.append(paragraph);
        }
      } catch (error) {
        clearResult(error.message || 'Check the measured values.');
      }
    },
    { signal }
  );
  add.addEventListener(
    'click',
    () => {
      addPour(true);
      invalidateOnEdit();
    },
    { signal }
  );
  rows.addEventListener(
    'click',
    (event) => {
      const remove = event.target.closest('[data-measured-remove]');

      if (remove && rows.children.length > 1) {
        remove.closest('fieldset').remove();
        labelRows();
        add.focus();
        invalidateOnEdit();
      }
    },
    { signal }
  );
  root.querySelector('#brew-measured-clear').addEventListener(
    'click',
    () => {
      form.reset();
      rows.replaceChildren();
      addPour();
      clearResult();
      form.querySelector('[data-measured="dose"]').focus();
    },
    { signal }
  );
  addPour();

  return {
    setReplay(recipe, overrides) {
      replay = recipe ? { recipe, overrides } : null;
      clearResult('Compare using the current replay settings.');
    }
  };
}
