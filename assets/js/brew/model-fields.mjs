import {
  DEFAULT_WATER_PARAMETERS,
  WATER_PARAMETER_BOUNDS,
  restoreSimulationSnapshot
} from './physics.mjs';

/** Read explicit water-model overrides without modifying the recipe. */
export function mountModelFields(root, signal) {
  const modelFields = [...root.querySelectorAll('[data-model-param]')];
  const automaticParameters = new Set(['effective_area_cm2', 'drain_conductance_g_s_per_cm']);

  function reset(snapshot = null) {
    const stored = restoreSimulationSnapshot(snapshot);
    modelFields.forEach((field) => {
      const key = field.dataset.modelParam;
      const auto = automaticParameters.has(key);

      if (stored !== null) {
        field.value = Object.hasOwn(stored, key) ? stored[key] : '';
      } else {
        field.value = auto ? '' : DEFAULT_WATER_PARAMETERS[key];
      }

      // An empty automatically derived value is different from an explicit zero.
      field.placeholder = auto ? 'Auto' : String(DEFAULT_WATER_PARAMETERS[key]);

      const [min, max] = WATER_PARAMETER_BOUNDS[key];
      field.min = min;
      field.max = max;
      field.required = false;
    });
  }

  function read() {
    for (const field of modelFields) {
      if (!field.checkValidity()) {
        field.closest('details').open = true;
        field.reportValidity();
        const label = field.closest('label')?.textContent.trim() || field.dataset.modelParam;
        throw new Error(
          `${label}: ${field.validationMessage || 'Enter a value within the displayed range.'}`
        );
      }
    }
    return Object.fromEntries(
      modelFields
        .filter((field) => field.value !== '')
        .map((field) => [field.dataset.modelParam, field.valueAsNumber])
    );
  }

  reset();
  root.querySelector('#brew-model-reset').addEventListener('click', () => reset(), { signal });

  return { reset, read };
}
