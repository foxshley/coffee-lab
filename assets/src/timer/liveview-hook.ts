import { mount, unmount } from 'svelte';

import BrewTimerComponent from './BrewTimer.svelte';
import { attemptKey, browserTimerEnvironment } from './log-attempt';
import { createTimerController, type TimerController } from './timer-controller';
import { recoverPendingBrew } from './pending-brew-storage';
import type { TimerRecipe, TimerStep } from './timer-types';

interface HookContext {
  el: HTMLElement;
  pushEvent(name: string, payload: unknown): Promise<unknown>;
}

interface MountedTimer {
  controller: TimerController;
  unmount: () => void;
}

const timers = new WeakMap<HTMLElement, MountedTimer>();
const mounting = new WeakMap<HTMLElement, object>();

/** LiveView owns navigation and persistence; Svelte owns this ignored subtree. */
export const BrewTimer = {
  async mounted(this: HookContext) {
    const token = {};
    mounting.set(this.el, token);

    const { recipe, pourSteps, canSave, historyUrl, recoveryScope, saveRecipeUrl } =
      this.el.dataset;

    if (!recipe || !pourSteps || !historyUrl) {
      throw new Error('Missing timer recipe or route data.');
    }

    const selected = JSON.parse(recipe) as TimerRecipe;
    const steps = JSON.parse(pourSteps) as TimerStep[];

    const saveEnabled = canSave === 'true';
    const recovery = saveEnabled
      ? await recoverPendingBrew(recoveryScope ?? '', attemptKey(selected))
      : undefined;

    if (mounting.get(this.el) !== token) return;
    mounting.delete(this.el);

    const controller = createTimerController({
      recipe: selected,
      canSave: saveEnabled,
      recovery,
      send: (payload) => this.pushEvent('log_brew', { ...payload, recovery_scope: recoveryScope }),
      environment: browserTimerEnvironment()
    });

    // The server-rendered pour guide remains useful without JavaScript. Once
    // mounted, its interactive replacement is the only owner of the markup.
    this.el.replaceChildren();

    const component = mount(BrewTimerComponent, {
      target: this.el,
      props: {
        controller,
        recipe: selected,
        steps,
        canSave: saveEnabled,
        historyUrl,
        saveRecipeUrl
      }
    });

    timers.set(this.el, {
      controller,
      unmount: () => {
        void unmount(component);
      }
    });
  },

  disconnected(this: HookContext) {
    timers.get(this.el)?.controller.disconnected();
  },

  destroyed(this: HookContext) {
    mounting.delete(this.el);
    const timer = timers.get(this.el);
    if (!timer) return;

    timer.controller.dispose();
    timer.unmount();
    timers.delete(this.el);
  }
};
