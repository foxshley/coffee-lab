import { mountDraft } from './draft.mjs';
import { createWaterSimulation } from './physics.mjs';
import { formatTime, replayState, REPLAY_SPEED, validateResolvedSchedule } from './replay.mjs';
import { createScene } from './scene.mjs';
import { createOverheadScene } from './overhead-scene.mjs';
import { createViewController } from './view-controller.mjs';
import { shouldDrawFrame, shouldContinueRendering } from './frame-pacing.mjs';
import { mountCalibrationPanel } from './calibration-panel.mjs';
import { mountModelFields } from './model-fields.mjs';
import { mountRecipeSave } from './recipe-save.mjs';

/**
 * One LiveView hook owns the local draft, camera and playback lifecycle.
 * The server serves the immutable baseline once; playback sends no events.
 */
export const BrewStudio = {
  mounted() {
    this.stopBrewStudio = mountStudio(this.el, (payload, onReply) =>
      this.pushEvent('save_recipe', payload, onReply)
    );
  },

  destroyed() {
    this.stopBrewStudio?.();
  }
};

function mountStudio(root, saveRecipe) {
  const $ = (selector) => root.querySelector(selector);
  const controls = {
    canvas: $('#brew-scene'),
    overhead: $('#brew-overhead-scene'),
    views: $('#brew-views'),
    viewControls: $('#brew-view-controls'),
    dock: $('.brew-dock'),
    fallback: $('#brew-fallback'),
    cameras: $('#brew-cameras'),
    sourceStatus: $('#brew-load-status'),
    retry: $('#brew-retry'),
    start: $('#brew-start'),
    error: $('#brew-error'),
    ratio: $('#brew-ratio-panel'),
    phase: $('#brew-phase'),
    meta: $('#brew-phase-meta'),
    playback: $('#brew-playback'),
    play: $('#brew-play'),
    seek: $('#brew-timeline'),
    clock: $('#brew-time'),
    steps: $('#brew-steps'),
    assumptions: $('#brew-assumptions'),
    target: $('#brew-target-drawdown'),
    visualLimit: $('#brew-visual-limit')
  };
  const cameraButtons = [...controls.cameras.querySelectorAll('[data-brew-camera]')];
  const viewButtons = [...controls.views.querySelectorAll('[data-brew-view]')];
  const statKeys = ['poured', 'pooled', 'retained', 'drained'];
  const statOutputs = statKeys.map((key) => $(`#brew-${key}`));
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const abort = new AbortController();
  const signal = abort.signal;
  const calibration = mountCalibrationPanel(root, signal);

  let recipe = null;
  let simulation = null;
  let preview = null;
  let replaySetup = null;
  let cameraMode = 'auto';
  let renderer = null;
  const preferenceKey = 'coffee-lab.studio-view';
  let initialView = '3d';

  try {
    initialView =
      new URLSearchParams(window.location.search).get('view') ||
      localStorage.getItem(preferenceKey) ||
      '3d';
  } catch {
    // Storage can be blocked by private browsing. The session still works.
  }

  const view = createViewController({
    initialView,
    create3D: () => createScene(controls.canvas),
    create2D: () =>
      createOverheadScene(controls.overhead, () => ({
        top: controls.viewControls.getBoundingClientRect().bottom + 8,
        bottom: controls.dock.getBoundingClientRect().top - 8
      }))
  });
  let running = false;
  let t = 0;
  let startTime = 0;
  let startOffset = 0;
  let raf = 0;
  let lastDraw = -Infinity;
  let lastStep = -2;
  let settleUntil = 0;
  const mountedAt = performance.now();
  const grams = new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  });

  function on(element, event, callback) {
    element.addEventListener(event, callback, { signal });
  }

  function showError(message, { waterMismatch = false, focus = false } = {}) {
    controls.error.textContent = message;
    controls.error.hidden = !message;
    $('#brew-validation').hidden = !message;
    $('#brew-water-actions').hidden = !message || !waterMismatch;

    const water = $('#brew_water_g');

    if (waterMismatch) {
      water.setAttribute('aria-invalid', 'true');
      water.setAttribute('aria-describedby', 'brew-error');
    } else {
      water.removeAttribute('aria-invalid');
      water.removeAttribute('aria-describedby');
    }

    if (message && focus) controls.error.focus({ preventScroll: true });
  }

  const draft = mountDraft(root, signal, {
    showError,
    onUpdate(update) {
      preview = update;

      if (!simulation && recipe) {
        controls.phase.textContent = preview.title ?? recipe.title;
        wakeCamera();
      }
    }
  });
  const modelFields = mountModelFields(root, signal);
  const recipeSave = mountRecipeSave(root, {
    signal,
    draft,
    readModelOverrides: modelFields.read,
    getRecipe: () => recipe,
    saveRecipe,
    onSaved(saved) {
      recipe = saved;
      modelFields.reset(saved.simulation_snapshot ?? null);
      draft.load(saved);
      showSetup();
    }
  });

  function configureRenderer() {
    renderer = view.configure(reduced.matches);
    const webgl = view.mode === '3d';
    const overhead = view.mode === '2d';
    controls.canvas.hidden = !webgl;
    controls.overhead.hidden = !overhead;
    controls.fallback.hidden = Boolean(renderer);
    controls.cameras.hidden = !webgl;
    controls.viewControls.hidden = reduced.matches;
    viewButtons.forEach((button) => {
      const mode = button.dataset.brewView;
      button.disabled = view.unavailable(mode);
      button.setAttribute('aria-pressed', String(view.mode === mode));
    });
    $('#brew-renderer-tag').textContent = webgl
      ? '3D view'
      : overhead
        ? '2D overhead view'
        : 'Step guide';
  }

  function loseRenderer() {
    view.fail(view.mode);
    configureRenderer();
  }

  function renderFrame(now = performance.now()) {
    if (running) {
      t = Math.min(simulation.duration_s, startOffset + ((now - startTime) * REPLAY_SPEED) / 1000);
      if (t >= simulation.duration_s) setRunning(false, now);
    }

    const state = replayState(simulation, t, (now - mountedAt) / 1000);
    let displayCapped = false;

    if (renderer) {
      try {
        const setup = simulation ? replaySetup : preview;
        displayCapped = renderer.draw({
          ...state,
          cameraMode,
          equipment: setup?.equipment,
          coffeeG: Number.isFinite(setup?.coffeeG) && setup.coffeeG > 0 ? setup.coffeeG : undefined
        });
      } catch {
        loseRenderer();
        if (renderer) wakeCamera();
      }
    }

    controls.visualLimit.hidden = !simulation || !displayCapped;
    if (!simulation) return;
    controls.seek.value = String(t);

    const stamp = `${formatTime(t)} / ${formatTime(simulation.duration_s)}`;

    if (controls.clock.value !== stamp) {
      controls.clock.value = stamp;
      controls.seek.setAttribute('aria-valuetext', stamp);
    }

    if (controls.phase.textContent !== state.phase) controls.phase.textContent = state.phase;
    setStats(state.sample);

    if (state.step !== lastStep) {
      [...controls.steps.children].forEach((b, i) => {
        if (i === state.step) b.setAttribute('aria-current', 'step');
        else b.removeAttribute('aria-current');
      });
      lastStep = state.step;
    }
  }

  function setStats(frame) {
    statKeys.forEach((key, index) => {
      const value = `${grams.format(frame[`${key}_g`])} g`;
      if (statOutputs[index].textContent !== value) statOutputs[index].textContent = value;
    });
  }

  function renderLoop(now) {
    raf = 0;
    if (document.hidden || signal.aborted) return;
    // Visible renderers follow the display refresh. The step guide only needs
    // periodic updates during playback.
    if (shouldDrawFrame(Boolean(renderer), now - lastDraw)) {
      lastDraw = now;
      renderFrame(now);
    }

    if (
      !raf &&
      shouldContinueRendering({
        running,
        webglVisible: !controls.canvas.hidden,
        idleOrbit: !simulation && cameraMode === 'auto',
        settling: now < settleUntil
      })
    ) {
      raf = requestAnimationFrame(renderLoop);
    }
  }

  function wakeCamera(now = performance.now()) {
    settleUntil = now + 1100;

    if (!renderer) {
      renderFrame(now);
      lastDraw = now;
    }

    // Coalesce changes into one frame instead of drawing in click handlers.
    // A stationary camera can sleep until the next interaction.
    if (!raf && !document.hidden && (running || renderer)) {
      renderer?.resetClock();
      raf = requestAnimationFrame(renderLoop);
    }
  }

  function setRunning(value, now = performance.now()) {
    running = value;

    if (value) {
      startOffset = t;
      startTime = now;
    }

    const done = simulation && t >= simulation.duration_s;
    controls.play.textContent = value ? 'Ⅱ' : done ? '↻' : '▶';
    controls.play.setAttribute(
      'aria-label',
      value ? 'Pause replay' : done ? 'Restart replay' : 'Resume replay'
    );
    settleUntil = now + 1100;
  }

  function seek(seconds) {
    t = Math.max(0, Math.min(simulation.duration_s, seconds));
    setRunning(false);
    wakeCamera();
  }

  function showSetup(focus = false) {
    simulation = null;
    replaySetup = null;
    calibration.setReplay(null);
    t = 0;
    setRunning(false);
    draft.form.hidden = false;
    controls.playback.hidden = true;
    controls.ratio.hidden = false;
    controls.meta.textContent = 'SET UP YOUR BREW';
    controls.phase.textContent = preview?.title ?? recipe.title;
    $('#brew-real-timer').href =
      `/timer/${encodeURIComponent(recipe.recipe_slug)}/${recipe.revision}`;
    recipeSave.syncRevision(recipe);
    if (focus) controls.start.focus({ preventScroll: true });
    wakeCamera();
  }

  function showPlayback(sim, draftRecipe) {
    simulation = sim;
    replaySetup = { equipment: draftRecipe.equipment, coffeeG: draftRecipe.coffee_g };
    calibration.setReplay(draftRecipe, sim.model_overrides);
    t = 0;
    lastStep = -2;
    draft.form.hidden = true;
    controls.playback.hidden = false;
    controls.ratio.hidden = true;
    controls.meta.textContent = 'BREW SIMULATION · 6×';
    controls.seek.max = String(sim.duration_s);

    const assumed = sim.pours.filter((pour) => pour.assumed_rate).length;
    const params = sim.parameters;
    const assumedMessage = assumed
      ? `${assumed} ${assumed === 1 ? 'pour uses' : 'pours use'} an assumed ${params.assumed_pour_rate_g_s} g/s. `
      : 'All pour timings come from your inputs. ';
    controls.assumptions.textContent =
      `${assumedMessage}The bed retains up to ${params.retention_g_per_g} g water per g coffee. ` +
      `Effective area ${params.effective_area_cm2} cm²; calm conductance ${params.drain_conductance_g_s_per_cm.toFixed(2)} g/s/cm. ` +
      (sim.hydraulics.manualConductance
        ? 'Manual conductance overrides individual resistance effects. '
        : `Illustrative resistance profiles: ${sim.hydraulics.profile.dripper ?? 'generic dripper'}, ${sim.hydraulics.profile.filter ?? 'generic filter'}. `) +
      `Surface-clear threshold: ${params.surface_clear_g} g pooled. These settings are not measurements.`;

    const target = draftRecipe.target_drawdown_s;
    controls.target.textContent = target
      ? `Recipe target: ${formatTime(target.min)}–${formatTime(target.max)}. Not an observed time or an input to the solver.`
      : 'No target drawdown is recorded.';
    $('#brew-model').open = false;
    $('#brew-measured').open = false;

    controls.steps.replaceChildren(
      ...sim.pours.map((pour, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.brewSeek = String(pour.start_s);
        button.textContent = `${formatTime(pour.start_s)}  Pour ${index + 1}`;

        return button;
      })
    );

    setRunning(true);
    wakeCamera();
    controls.play.focus({ preventScroll: true });
  }

  async function loadRecipe() {
    controls.retry.hidden = true;
    controls.sourceStatus.hidden = false;
    controls.sourceStatus.textContent = 'Loading recipe…';

    try {
      let data;

      if (root.dataset.baselineUrl) {
        const response = await fetch(root.dataset.baselineUrl, {
          signal,
          credentials: 'same-origin',
          headers: { Accept: 'application/json' }
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        data = await response.json();
      } else {
        data = JSON.parse(root.dataset.selected);
      }

      modelFields.reset(data.simulation_snapshot ?? null);
      draft.load(data);
      recipe = data;
      controls.sourceStatus.hidden = true;
      controls.start.disabled = false;
      showSetup();
    } catch (error) {
      if (signal.aborted) return;
      controls.sourceStatus.textContent = error?.message || 'The recipe could not load.';
      controls.retry.hidden = false;
    }
  }

  on(controls.retry, 'click', loadRecipe);
  on(draft.form, 'submit', (event) => {
    event.preventDefault();
    if (!recipe) return;
    try {
      const draftRecipe = draft.read();
      const sim = createWaterSimulation(draftRecipe, modelFields.read());
      validateResolvedSchedule(sim.pours);
      showError('');
      showPlayback(sim, draftRecipe);
    } catch (error) {
      showError(error?.message ?? 'This pour schedule could not be simulated.', {
        waterMismatch: error?.name === 'WaterMismatchError',
        focus: true
      });
    }
  });

  on(controls.play, 'click', () => {
    if (!simulation) return;
    if (running) {
      renderFrame();
      setRunning(false);
    } else {
      if (t >= simulation.duration_s) t = 0;
      setRunning(true);
    }

    wakeCamera();
  });

  on(controls.seek, 'input', () => seek(controls.seek.valueAsNumber));
  on(controls.steps, 'click', (event) => {
    const button = event.target.closest('[data-brew-seek]');
    if (button && simulation) seek(Number(button.dataset.brewSeek));
  });
  on($('#brew-reset'), 'click', () => showSetup(true));
  on(controls.cameras, 'click', (event) => {
    const button = event.target.closest('[data-brew-camera]');
    if (!button) return;
    cameraMode = button.dataset.brewCamera;
    cameraButtons.forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
    wakeCamera();
  });

  on(controls.views, 'click', (event) => {
    const button = event.target.closest('[data-brew-view]');
    if (!button || button.disabled) return;
    const mode = button.dataset.brewView;
    view.select(mode);

    try {
      localStorage.setItem(preferenceKey, mode);
    } catch {
      // Switching views does not depend on persistent storage.
    }

    configureRenderer();
    wakeCamera();
  });

  on(reduced, 'change', () => {
    configureRenderer();
    wakeCamera();
  });
  on(controls.canvas, 'webglcontextlost', (event) => {
    event.preventDefault();
    view.fail('3d');
    configureRenderer();
    wakeCamera();
  });
  on(controls.canvas, 'webglcontextrestored', () => {
    view.restore('3d');
    configureRenderer();
    wakeCamera();
  });
  on(window, 'resize', () => wakeCamera());
  on(document, 'visibilitychange', () => {
    if (document.hidden && running) {
      renderFrame();
      setRunning(false);
    } else if (!document.hidden) {
      renderer?.resetClock();
      wakeCamera();
    }
  });

  configureRenderer();
  wakeCamera();
  loadRecipe();

  return () => {
    recipeSave.dispose();
    abort.abort();
    cancelAnimationFrame(raf);
    view.dispose();
  };
}
