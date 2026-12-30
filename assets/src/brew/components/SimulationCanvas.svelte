<script lang="ts">
  import { onMount, tick } from 'svelte';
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

  const cameras: CameraMode[] = ['auto', 'overhead', 'macro'];
  const views: ViewMode[] = ['3d', '2d'];
  let renderLoop: ReturnType<typeof mountRenderLoop> | undefined;

  // The caller supplies playback state. This component owns only the visual
  // controls, canvas layout and lifetime of the rendering engine.
  export function wake(now?: number) {
    renderLoop?.wake(now);
  }

  onMount(() => {
    renderLoop = mountRenderLoop({
      canvas,
      overhead,
      viewport: () => ({
        top: viewControls.getBoundingClientRect().bottom + 8,
        bottom: dockTop() - 8
      }),
      getFrame: (now) => getFrame(now, cameraMode),
      onFrame: (capped) => onFrame(capped),
      onViewChange(value) {
        view = value;
        void tick().then(() => wake());
      },
      onHidden: (now) => onHidden(now)
    });

    return () => {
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

<header class="brew-header">
  <div class="brew-brand">COFFEE LAB</div>
  <nav class="brew-header-actions" aria-label="Coffee Lab">
    <a
      href={libraryHref}
      class="brew-library-link"
      data-phx-link={liveNavigation ? 'redirect' : undefined}
      data-phx-link-state={liveNavigation ? 'push' : undefined}
    >
      Recipes
    </a>
    <a
      href={timerHref}
      data-phx-link={liveNavigation ? 'redirect' : undefined}
      data-phx-link-state={liveNavigation ? 'push' : undefined}
      class="brew-library-link"
      id="brew-real-timer"
      aria-label="Real brew timer"
      title="Uses the saved recipe revision, not the unsaved draft"
    >
      Timer
    </a>
    <span class="sr-only" id="brew-renderer-tag" role="status">
      {view.mode === '3d' ? '3D view' : view.mode === '2d' ? '2D overhead view' : 'Step guide'}
    </span>
  </nav>
</header>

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
        onclick={() => {
          cameraMode = mode;
          renderLoop?.wake();
        }}
      >
        {mode[0].toUpperCase() + mode.slice(1)}
      </button>
    {/each}
  </div>
</div>
