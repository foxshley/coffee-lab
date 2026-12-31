import { formatTime } from '../brew/simulation/replay';
import { createLogSession } from './log-session';
import type { TimerOptions, TimerRecipe, TimerView } from './timer-types';

export function elapsedMs(offset: number, started: number | null, now: number): number {
  return offset + (started === null ? 0 : Math.max(0, now - started));
}

function currentCue(
  recipe: TimerRecipe,
  startedAt: string | null,
  finished: boolean,
  index: number
): string {
  if (startedAt === null) return 'Ready to start';
  if (finished) return 'Brew finished';

  const next = recipe.pours[index + 1];

  if (index < 0) {
    return next ? `First pour at ${formatTime(next.start_s)}` : 'Drawdown when ready';
  }

  const current = recipe.pours[index];
  const following = next ? ` · Next at ${formatTime(next.start_s)}` : ' · Drawdown when ready';

  return `Pour ${index + 1}: ${current.grams} g${following}`;
}

/**
 * The real timer's accumulated monotonic time is independent of the wall-clock
 * start timestamp and the accelerated studio replay. Form state and save
 * recovery belong to the separate log session.
 */
export function createTimerController(options: TimerOptions) {
  const { recipe, canSave, environment } = options;
  const subscribers = new Set<(view: TimerView) => void>();
  const log = createLogSession(options, publish);

  // Only a complete, persisted observation can restore timing after reload.
  // Never infer elapsed time from a wall-clock timestamp.
  let offset = log.restoredTiming?.elapsedMs ?? 0;
  let started: number | null = null;
  // A separate clock includes pauses and continues after Finish until submission.
  let physicalStart: number | null = null;
  let startedAt: string | null = log.restoredTiming?.startedAt ?? null;
  let finished = log.restoredTiming !== null;
  let disposed = false;
  let lastView: TimerView | null = null;

  function current(): number {
    return elapsedMs(offset, started, environment.monotonicNow());
  }

  function snapshot(): TimerView {
    const seconds = current() / 1000;
    const activeStep =
      startedAt === null ? -1 : recipe.pours.findLastIndex((pour) => pour.start_s <= seconds);
    const logView = log.snapshot();

    return {
      ...logView,
      elapsed: formatTime(seconds),
      activeStep,
      cue: currentCue(recipe, startedAt, finished, activeStep),
      toggleLabel: started !== null ? 'Pause' : startedAt ? 'Resume' : 'Start',
      canToggle: !finished,
      canFinish: startedAt !== null && !finished,
      canMarkMeasurement: canSave && physicalStart !== null && !logView.measurementsLocked,
      logVisible: finished && canSave,
      canSubmit: finished && logView.canSubmit
    };
  }

  function publish(view = snapshot()): void {
    if (disposed) return;

    lastView = view;

    for (const subscriber of subscribers) {
      subscriber(view);
    }
  }

  function subscribe(subscriber: (view: TimerView) => void): () => void {
    subscribers.add(subscriber);
    subscriber(snapshot());

    return () => subscribers.delete(subscriber);
  }

  function tick(): void {
    if (started === null || disposed) return;

    const next = snapshot();

    // A visible change can occur during a fractional-second pour boundary,
    // even when the formatted timer value has not changed yet.
    if (next.elapsed !== lastView?.elapsed || next.activeStep !== lastView?.activeStep) {
      publish(next);
    }
  }

  function pause(): void {
    offset = current();
    started = null;
  }

  function toggle(): void {
    if (finished || disposed) return;

    if (started === null) {
      const now = environment.monotonicNow();
      if (startedAt === null) {
        startedAt = environment.wallClockNow();
        physicalStart = now;
      }
      started = now;
    } else {
      pause();
    }

    publish();
  }

  function finish(): void {
    if (startedAt === null || finished || disposed) return;

    pause();
    finished = true;
    publish();
  }

  async function reset(): Promise<void> {
    if (disposed || !(await log.reset()) || disposed) return;

    offset = 0;
    started = null;
    startedAt = null;
    physicalStart = null;
    finished = false;
    publish();
  }

  function markMeasurement(field: 'surface_clear_s' | 'beverage_at_s'): void {
    if (!canSave || disposed || physicalStart === null || log.snapshot().measurementsLocked) return;

    // Never convert wall-clock changes or restored active elapsed time into a physical timestamp.
    const seconds = (environment.monotonicNow() - physicalStart) / 1000;
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 86_400) return;
    log.setMeasurement(field, (Math.round(seconds * 10) / 10).toFixed(1));
  }

  async function submit(): Promise<void> {
    if (!finished || !startedAt || disposed) return;

    await log.submit(startedAt, Math.floor(current() / 1000));
  }

  function dispose(): void {
    disposed = true;
    log.dispose();
    subscribers.clear();
  }

  return {
    subscribe,
    snapshot,
    tick,
    toggle,
    finish,
    reset,
    markMeasurement,
    setMeasurement: log.setMeasurement,
    setDetails: log.setDetails,
    setDetailError: log.setDetailError,
    submit,
    disconnected: log.disconnected,
    dispose
  };
}

export type TimerController = ReturnType<typeof createTimerController>;
