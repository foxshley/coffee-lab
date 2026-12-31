import { mount, unmount } from 'svelte';

import BrewComparison from './BrewComparison.svelte';

interface HookContext {
  el: HTMLElement;
}

const components = new WeakMap<HTMLElement, ReturnType<typeof mount>>();

export const RecordedBrewComparison = {
  mounted(this: HookContext) {
    const { recipe, observation } = this.el.dataset;

    try {
      if (!recipe || !observation) throw new Error('Missing recorded brew data.');
      const component = mount(BrewComparison, {
        target: this.el,
        props: { recipe: JSON.parse(recipe), observation: JSON.parse(observation) }
      });
      components.set(this.el, component);
    } catch {
      this.el.textContent = 'Recorded brew comparison unavailable.';
    }
  },
  destroyed(this: HookContext) {
    const component = components.get(this.el);
    if (component) void unmount(component);
    components.delete(this.el);
  }
};
