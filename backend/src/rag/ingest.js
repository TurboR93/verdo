// Ingest: porta le ricette di Spoonacular dentro la RAG.
//
//   1. scarica una lista di ricette da Spoonacular;
//   2. per ogni ricetta fa scrivere all'LLM una "frase caratteristica";
//   3. calcola l'embedding di frase + titolo + tag + ingredienti;
//   4. salva frase, metadati ed embedding nel database vettoriale.

import { config } from '../config.js';
import { getClient } from '../llm/client.js';
import { fetchRecipes } from './spoonacular.js';
import { embed } from '#embedder';
import { hasRecipe, remove, upsert } from './vectorStore.js';

const PHRASE_BATCH = 10;

// Il vincolo plant-based non si affida solo al filtro "vegan" di Spoonacular, che a
// volte sbaglia (es. un curry con brodo d'ossa di manzo). Si scartano le ricette con
// carne, pesce o gelatina tra gli ingredienti, a meno che la riga indichi un sostituto
// vegetale ("vegan sausage", "chicken-style seasoning", "vegetable or chicken broth").
const ANIMAL_WORDS =
  /\b(beef|chicken|pork|bacon|ham|lamb|turkey|veal|sausages?|pepperoni|prosciutto|salami|chorizo|fish|salmon|tuna|cod|shrimps?|prawns?|crab|lobster|anchov(?:y|ies)|sardines?|clams?|mussels?|oysters?|scallops?|gelatine?|lard|bone broth)\b/i;
const PLANT_QUALIFIERS =
  /\b(vegan|vegetarian|plant[- ]based|meatless|meat[- ]free|free|style|substitute|replacer|imitation|soy|tofu|seitan|tempeh|jackfruit|mushrooms?|vegetables?|veggie|lettuce)\b/i;

/** Ingredienti di origine animale trovati nella ricetta (vuoto se è davvero vegana). */
export const animalIngredients = (recipe) =>
  recipe.ingredients.filter((line) => ANIMAL_WORDS.test(line) && !PLANT_QUALIFIERS.test(line));

const PHRASE_PROMPT = `For each recipe below, write ONE characteristic sentence in English (max 30 words) that captures what makes the dish distinctive: main flavors, texture, and the occasion it suits. Be concrete and appetizing; do not just repeat the title.

Reply with exactly one line per recipe, in the same order, in this format and nothing else:
<id>|<sentence>

Recipes:
`;

const firstSentence = (text) => (text.match(/^.*?[.!?](\s|$)/)?.[0] ?? text).trim().slice(0, 240);

/** Frasi caratteristiche generate dall'LLM. Ritorna una Map id -> frase. */
async function generatePhrases(recipes) {
  const phrases = new Map();

  for (let i = 0; i < recipes.length; i += PHRASE_BATCH) {
    const batch = recipes.slice(i, i + PHRASE_BATCH);
    const list = batch
      .map(
        (r) =>
          `id ${r.id} — ${r.title}\n  tags: ${r.tags.join(', ') || 'n/a'}\n` +
          `  ingredients: ${r.ingredients.slice(0, 12).join('; ')}\n  summary: ${r.summary.slice(0, 280)}`,
      )
      .join('\n\n');

    const response = await getClient().messages.create({
      model: config.model,
      max_tokens: 4000,
      output_config: { effort: 'low' },
      messages: [{ role: 'user', content: PHRASE_PROMPT + list }],
    });

    const text = response.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');

    for (const line of text.split('\n')) {
      const match = line.match(/^\s*(?:id\s*)?(\d+)\s*\|\s*(.+?)\s*$/i);
      if (match) phrases.set(Number(match[1]), match[2]);
    }
  }

  return phrases;
}

/** Testo che viene trasformato in vettore: la frase conta di più, il resto dà contesto. */
export const embeddingText = (doc) =>
  [
    doc.phrase,
    doc.title,
    doc.tags.length ? `Tags: ${doc.tags.join(', ')}.` : '',
    `Ingredients: ${doc.ingredients.slice(0, 15).join(', ')}.`,
  ]
    .filter(Boolean)
    .join(' ');

/**
 * Esegue un ingest. Le ricette già presenti vengono saltate, a meno di `force`.
 * Le ricette non vegane vengono scartate (e tolte dal database se c'erano già).
 * Ritorna un riepilogo { fetched, added, skipped, rejected, total }.
 */
export async function ingestRecipes({ query, number = 20, offset = 0, force = false } = {}) {
  const fetched = await fetchRecipes({ query, number, offset });

  const rejected = fetched
    .map((recipe) => ({ id: recipe.id, title: recipe.title, found: animalIngredients(recipe) }))
    .filter((entry) => entry.found.length);
  const rejectedIds = new Set(rejected.map((entry) => entry.id));
  if (rejected.length) await remove([...rejectedIds]);

  const fresh = [];
  for (const recipe of fetched) {
    if (rejectedIds.has(recipe.id)) continue;
    if (force || !(await hasRecipe(recipe.id))) fresh.push(recipe);
  }

  if (fresh.length) {
    const phrases = await generatePhrases(fresh);
    for (const recipe of fresh) {
      // Se l'LLM ha saltato una riga si ripiega sulla prima frase del riassunto.
      recipe.phrase = phrases.get(recipe.id) || firstSentence(recipe.summary) || recipe.title;
    }

    const vectors = await embed(fresh.map(embeddingText));
    fresh.forEach((recipe, index) => (recipe.embedding = vectors[index]));
  }

  const total = await upsert(fresh);

  return {
    fetched: fetched.length,
    added: fresh.length,
    skipped: fetched.length - rejected.length - fresh.length,
    rejected,
    total,
  };
}
