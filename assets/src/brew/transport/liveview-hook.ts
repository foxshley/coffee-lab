import { mount, unmount } from 'svelte';
import type { HookInterface } from 'phoenix_live_view';
import BrewStudio from '../BrewStudio.svelte';
import { parseRecipe } from '../domain/recipe-codec';
import { parseCatalog } from '../domain/catalog';
import type { SaveReply, SaveRequest } from './recipe-save';
import type { ExperimentMode } from '../state/brew-experiment';

interface StudioHook extends HookInterface {
  studio?: ReturnType<typeof mount>;
}

/** LiveView owns persistence and navigation, while Svelte owns the ignored studio subtree. */
export const BrewStudioHook = {
  mounted(this: StudioHook) {
    const {
      selected,
      reference,
      catalog,
      canSave,
      baselineUrl,
      experimentMode,
      resumePlayback,
      ownerSignOut
    } = this.el.dataset;

    if (!selected || !reference || !catalog) {
      this.el.textContent = 'Brew studio data is unavailable.';
      return;
    }

    try {
      const experiment: ExperimentMode | undefined =
        experimentMode === 'copy' || experimentMode === 'revision' ? experimentMode : undefined;

      const props = {
        selected: parseRecipe(JSON.parse(selected)),
        reference: parseRecipe(JSON.parse(reference)),
        catalog: parseCatalog(JSON.parse(catalog)),
        canSave: canSave === 'true',
        canUpdate: !baselineUrl,
        baselineUrl,
        experimentMode: experiment,
        resumePlayback: resumePlayback === 'true',
        ownerSignOut: ownerSignOut === 'true',
        saveRecipe: (request: SaveRequest, reply: (value: SaveReply) => void) =>
          this.pushEvent('save_recipe', request).then((value: SaveReply) => {
            if (value.ok && value.recipe) value = { ...value, recipe: parseRecipe(value.recipe) };
            reply(value);
          })
      };

      this.el.replaceChildren();
      this.studio = mount(BrewStudio, { target: this.el, props });
    } catch {
      this.el.textContent =
        'The studio could not load the recipe. Open the recipe library to try again.';
    }
  },

  destroyed(this: StudioHook) {
    if (this.studio) void unmount(this.studio);
    this.studio = undefined;
  }
};
