// Ricette online: le stesse di backend/data/recipes.json, incluse nel pacchetto al
// momento del deploy, con i vettori calcolati da Workers AI (npm run embed-cloudflare).

import source from '../../data/recipes.json';
import vectors from '../../data/embeddings-cloudflare.json';

export async function readRecipes() {
  return {
    model: vectors.model,
    recipes: source.recipes
      .filter((recipe) => vectors.embeddings[recipe.id])
      .map((recipe) => ({ ...recipe, embedding: vectors.embeddings[recipe.id] })),
  };
}

export async function writeRecipes() {
  throw new Error('Online le ricette sono di sola lettura: rifare ingest e deploy in locale.');
}
