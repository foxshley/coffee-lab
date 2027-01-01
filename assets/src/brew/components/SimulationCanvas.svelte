<script lang="ts">
  import { onMount, tick } from 'svelte';
  import AppNavigation from '../../navigation/AppNavigation.svelte';
  import type { SceneViewport } from '../rendering/types';
  import {
    mountRenderLoop,
    type CameraMode,
    type ViewMode,
    type ViewState,
    type RenderState
  } from '../rendering/render-loop';

  interface Props {
    timerHref: string;
    libraryHref?: string;
    liveNavigation?: boolean;
    ownerSignOut?: boolean;
    dockTop: () => number;
    getFrame: (
      now: number,
      camera: CameraMode
    ) => {
      state: RenderState;
      running: boolean;
      idleOrbit: boolean;
    };
    onFrame: (capped: boolean) => void;
    onHidden: (now: number) => void;
  }

  let {
    timerHref,
    libraryHref = '/recipes',
    liveNavigation = false,
    ownerSignOut = false,
    dockTop,
    getFrame,
    onFrame,
    onHidden
  }: Props = $props();

  let canvas: HTMLCanvasElement;
  let overhead: HTMLCanvasElement;
  let viewControls: HTMLDivElement;
  let cameraMode = $state<CameraMode>('auto');
  let view = $state.raw<ViewState>({
    mode: null,
    reducedMotion: false,
    unavailable: { '3d': false, '2d': false }
  });

  function selectCamera(mode: CameraMode) {
    cameraMode = mode;
    renderLoop?.wake();
  }

  // Only contextual editors in the tool rail are positioned beside the scene.
  // Inline dock details can share inspector typography without occupying that space.
  const sideInspector = '.brew-tool-rail > details > .brew-inspector';

  const cameras: CameraMode[] = ['auto', 'overhead', 'macro'];
  const views: ViewMode[] = ['3d', '2d'];
  let renderLoop: ReturnType<typeof mountRenderLoop> | undefined;
  let sceneViewport: SceneViewport = { top: 0, bottom: 600 };

  // The caller supplies playback state. This component owns only the visual
  // controls, canvas layout and lifetime of the rendering engine.
  export function wake(now?: number) {
    renderLoop?.wake(now);
  }

  onMount(() => {
    const stage = canvas.closest<HTMLElement>('#brew-studio');
    const dock = stage?.querySelector<HTMLElement>('.brew-dock');

    function measureScene() {
      if (!stage) return;

      const area = stage.getBoundingClientRect();
      const controls = viewControls.hidden ? area.top : viewControls.getBoundingClientRect().bottom;
      const navigation = stage.querySelector('.app-navigation')?.getBoundingClientRect();
      const panel = stage.querySelector<HTMLElement>(
        '.brew-tool-rail > details[open] > .brew-inspector'
      );
      const sheet = panel?.getBoundingClientRect();
      const top = Math.max(0, Math.max(controls, navigation?.bottom ?? area.top) - area.top + 9);
      const bottom = Math.max(top + 1, Math.min(area.height, dockTop() - area.top - 12));
      let right = area.width;

      if (sheet && sheet.width > 0 && panel?.getAttribute('aria-modal') !== 'true') {
        if (area.width >= 760 && area.height > 500) {
          right = Math.max(1, sheet.left - area.left - 18);
        }
      }

      sceneViewport = { top, bottom, left: 0, right };
      renderLoop?.wake();
    }

    measureScene();
    const observer = new ResizeObserver(measureScene);
    if (stage) observer.observe(stage);
    if (dock) observer.observe(dock);
    observer.observe(viewControls);
    const navigation = stage?.querySelector('.app-navigation');
    if (navigation) observer.observe(navigation);
    for (const panel of stage?.querySelectorAll(sideInspector) ?? []) observer.observe(panel);
    stage?.addEventListener('toggle', measureScene, true);

    renderLoop = mountRenderLoop({
      canvas,
      overhead,
      viewport: () => sceneViewport,
      getFrame: (now) => getFrame(now, cameraMode),
      onFrame: (capped) => onFrame(capped),
      onViewChange(value) {
        view = value;
        void tick().then(() => wake());
      },
      onHidden: (now) => onHidden(now)
    });

    return () => {
      observer.disconnect();
      stage?.removeEventListener('toggle', measureScene, true);
      renderLoop?.dispose();
      renderLoop = undefined;
    };
  });
</script>

<canvas
  id="brew-scene"
  aria-label="Illustrative 3D pour-over"
  bind:this={canvas}
  hidden={view.mode !== '3d'}
></canvas>
<canvas
  id="brew-overhead-scene"
  aria-label="Illustrative 2D overhead pour-over"
  bind:this={overhead}
  hidden={view.mode !== '2d'}
></canvas>

<div id="brew-fallback" hidden={view.mode !== null}>
  <span class="hero-beaker size-16" aria-hidden="true"></span>
  <p>Step guide</p>
  <small>Modelled water and timing are available without 3D.</small>
</div>

<AppNavigation
  current="studio"
  studioHref={liveNavigation ? '/brew' : '#brew'}
  recipesHref={libraryHref}
  {timerHref}
  live={liveNavigation}
  {ownerSignOut}
  immersive
/>
<span class="sr-only" id="brew-renderer-tag" role="status">
  {view.mode === '3d' ? '3D view' : view.mode === '2d' ? '2D overhead view' : 'Step guide'}
</span>

<div
  class="brew-view-controls"
  id="brew-view-controls"
  bind:this={viewControls}
  hidden={view.reducedMotion}
>
  <div class="brew-cameras" id="brew-views" role="group" aria-label="Simulation view">
    {#each views as mode}
      <button
        type="button"
        data-brew-view={mode}
        aria-pressed={view.mode === mode}
        disabled={view.unavailable[mode]}
        onclick={() => renderLoop?.select(mode)}
      >
        {mode.toUpperCase()}
      </button>
    {/each}
  </div>

  <div
    class="brew-cameras"
    id="brew-cameras"
    role="group"
    aria-label="Camera view"
    hidden={view.mode !== '3d'}
  >
    {#each cameras as mode}
      <button
        type="button"
        data-brew-camera={mode}
        aria-pressed={cameraMode === mode}
        onclick={() => selectCamera(mode)}
      >
        {mode[0].toUpperCase() + mode.slice(1)}
      </button>
    {/each}
  </div>

  <div class="brew-cameras compact-camera" hidden={view.mode !== '3d'}>
    <label class="sr-only" for="brew-camera-select">Camera view</label>
    <select
      id="brew-camera-select"
      value={cameraMode}
      onchange={(event) => selectCamera(event.currentTarget.value as CameraMode)}
    >
      {#each cameras as mode}
        <option value={mode}>{mode[0].toUpperCase() + mode.slice(1)}</option>
      {/each}
    </select>
  </div>
</div>

<style>
  #brew-camera-select {
    min-height: var(--brew-control-height);
    padding: 5px 10px;
    border: 1px solid var(--brew-line-strong);
    border-radius: var(--brew-radius-field);
    background: var(--brew-surface);
    color: var(--brew-ink);
    font-size: 0.875rem;
  }
</style>
