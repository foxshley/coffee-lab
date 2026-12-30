import { mount, unmount } from 'svelte';

import BrewTimerComponent from './BrewTimer.svelte';
import { browserTimerEnvironment } from './log-attempt';
import { createTimerController, type TimerController } from './timer-controller';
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

/** LiveView owns navigation and persistence; Svelte owns this ignored subtree. */
export const BrewTimer = {
  mounted(this: HookContext) {
    const { recipe, pourSteps, canSave, historyUrl } = this.el.dataset;

    if (!recipe || !pourSteps || !historyUrl) {
      throw new Error('Missing timer recipe or route data.');
    }

    const selected = JSON.parse(recipe) as TimerRecipe;
    const steps = JSON.parse(pourSteps) as TimerStep[];

    const controller = createTimerController({
      recipe: selected,
      canSave: canSave === 'true',
      send: (payload) => this.pushEvent('log_brew', payload),
      environment: browserTimerEnvironment()
    });

    // The server-rendered pour guide remains useful without JavaScript. Once
    // mounted, its interactive replacement is the only owner of the markup.
    this.el.replaceChildren();

    const component = mount(BrewTimerComponent, {
      target: this.el,
      props: { controller, recipe: selected, steps, canSave: canSave === 'true', historyUrl }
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
    const timer = timers.get(this.el);
    if (!timer) return;

    timer.controller.dispose();
    timer.unmount();
    timers.delete(this.el);
  }
};
