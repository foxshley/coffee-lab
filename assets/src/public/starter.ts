import type { Catalog } from '../brew/domain/catalog';
import { parseRecipe } from '../brew/domain/recipe-codec';
import { recipeTemplate } from '../brew/domain/templates';

// Public fixtures are generated from the generic templates, not the owner's database.
export const starterRecipe = parseRecipe({
  ...recipeTemplate('v60-daily'),
  recipe_slug: 'v60-daily',
  revision: 1,
  schema_version: 1
});

export const starterCatalog: Catalog = {
  beans: [],
  dripper: ['Hario V60', 'CAFEC Deep 27', 'UD71', 'Origami ReWork', 'Timemore Crystal Eye'].map(
    (model) => ({ model })
  ),
  grinder: [{ model: 'Timemore S5 Pro' }],
  filter: [],
  server: []
};
