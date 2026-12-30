import { requestId } from '../domain/request-id';

/** Keep the human name separate from the stable, URL-safe recipe identity. */
export function recipeSlug(title: string, nonce: string = requestId()): string {
  const suffix = nonce.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!suffix || suffix.length > 40) throw new RangeError('Invalid recipe identity suffix.');

  const name = title
    .normalize('NFKD')
    .replace(/\p{Mark}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const stem = (name || 'recipe').slice(0, 79 - suffix.length).replace(/-+$/g, '');
  return `${stem}-${suffix}`;
}

// Keep the same generated slug across an uncertain save acknowledgement.
export function createRecipeIdentity() {
  let previous: { title: string; slug: string } | undefined;

  return {
    forTitle(title: string): string {
      if (previous?.title !== title) previous = { title, slug: recipeSlug(title) };
      return previous.slug;
    },

    clear() {
      previous = undefined;
    }
  };
}
