// One pour row owns its markup and the conversion to the recipe wire format.
const AGITATION_OPTIONS = Object.freeze([
  ['none', 'None'],
  ['minimal', 'Minimal'],
  ['swirl', 'Swirl'],
  ['stir', 'Stir']
]);

const readNumber = (input) => input.valueAsNumber;

export function createPourRow(root, data) {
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

  for (const [value, label] of AGITATION_OPTIONS) {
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

export function setTimingMode(row, clear = false) {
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

export function readPour(row) {
  const input = (key) => row.querySelector(`[data-pour="${key}"]`);
  const timing = input('timing').value;

  return {
    start_s: readNumber(input('start')),
    grams: readNumber(input('grams')),
    duration_s: timing === 'duration' ? readNumber(input('value')) : null,
    rate_g_s: timing === 'rate' ? readNumber(input('value')) : preservedRate(row, timing, input),
    agitation: input('agitation').value || null
  };
}

function preservedRate(row, timing, input) {
  if (timing !== 'duration' || !row.dataset.recordedTiming) return null;
  const original = JSON.parse(row.dataset.recordedTiming);

  return Number(original.duration_s) === readNumber(input('value')) &&
    Number(original.grams) === readNumber(input('grams'))
    ? Number(original.rate_g_s)
    : null;
}
