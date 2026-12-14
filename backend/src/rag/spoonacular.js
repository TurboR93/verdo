// Client minimale per le API Spoonacular (https://spoonacular.com/food-api/docs).
// Viene usato solo in fase di ingest, per scaricare le ricette da inserire nella RAG:
// durante la chat Spoonacular non viene mai chiamato.

import { config } from '../config.js';

const BASE_URL = 'https://api.spoonacular.com';

export class SpoonacularError extends Error {}

async function request(path, params = {}) {
  if (!config.spoonacularKey) {
    throw new SpoonacularError(
      'Chiave Spoonacular non configurata sul server (SPOONACULAR_API_KEY).',
    );
  }

  const url = new URL(BASE_URL + path);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }

  let res;
  try {
    res = await fetch(url, {
      headers: { 'x-api-key': config.spoonacularKey },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new SpoonacularError('Spoonacular non raggiungibile in questo momento.');
  }

  if (res.status === 401) throw new SpoonacularError('Chiave Spoonacular non valida.');
  if (res.status === 402) {
    throw new SpoonacularError('Quota giornaliera Spoonacular esaurita: riprovare domani.');
  }
  if (!res.ok) throw new SpoonacularError(`Errore Spoonacular (HTTP ${res.status}).`);

  return res.json();
}

const stripHtml = (html = '') => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const truncate = (text, max) => (text.length > max ? text.slice(0, max).trimEnd() + '…' : text);
const safeUrl = (url) => (typeof url === 'string' && /^https?:\/\//.test(url) ? url : null);

/** Converte una ricetta Spoonacular nel formato dei documenti della RAG (senza embedding). */
function toDocument(recipe) {
  const instructions = (recipe.analyzedInstructions ?? [])
    .flatMap((block) => block.steps ?? [])
    .map((step) => step.step?.trim())
    .filter(Boolean);

  const tags = [
    ...(recipe.dishTypes ?? []),
    ...(recipe.cuisines ?? []),
    ...(recipe.diets ?? []),
  ].map((tag) => tag.toLowerCase());

  return {
    id: recipe.id,
    title: recipe.title,
    sourceUrl: safeUrl(recipe.sourceUrl),
    image: safeUrl(recipe.image),
    summary: truncate(stripHtml(recipe.summary), 500),
    ingredients: (recipe.extendedIngredients ?? []).map((ing) => ing.original).filter(Boolean),
    instructions,
    tags: [...new Set(tags)],
    readyInMinutes: recipe.readyInMinutes ?? null,
    servings: recipe.servings ?? null,
    glutenFree: Boolean(recipe.glutenFree),
    dairyFree: Boolean(recipe.dairyFree),
  };
}

/**
 * Scarica una pagina di ricette vegane complete di ingredienti e procedimento.
 * `query` è facoltativa: senza, si ottengono le più popolari.
 */
export async function fetchRecipes({ query, number = 20, offset = 0 } = {}) {
  const data = await request('/recipes/complexSearch', {
    query,
    diet: 'vegan', // il vincolo plant-based è applicato alla fonte
    number,
    offset,
    addRecipeInformation: true,
    fillIngredients: true,
    instructionsRequired: true,
    sort: 'popularity',
  });

  return (data.results ?? [])
    .map(toDocument)
    .filter((doc) => doc.ingredients.length && doc.instructions.length);
}
