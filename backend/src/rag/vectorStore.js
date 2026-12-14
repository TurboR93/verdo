// Database vettoriale della RAG.
//
// Ogni documento è una ricetta con i suoi metadati, la frase caratteristica e
// l'embedding:
//   { id, title, sourceUrl, image, summary, phrase, ingredients[], instructions[],
//     tags[], readyInMinutes, servings, glutenFree, dairyFree, embedding[] }
//
// I documenti stanno in un file JSON (backend/data/recipes.json) caricato in memoria.
// Con qualche centinaio di ricette il confronto con tutti i vettori richiede pochi
// millisecondi; oltre le decine di migliaia servirebbe un vero vector DB (pgvector, Pinecone…).

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const RAG_FILE = process.env.RAG_FILE || path.resolve(here, '../../data/recipes.json');

let store = null; // { model, recipes: [] }

async function load() {
  if (store) return store;
  try {
    store = JSON.parse(await fs.readFile(RAG_FILE, 'utf8'));
  } catch {
    store = { model: config.embeddingModel, recipes: [] };
  }
  store.recipes ??= [];
  if (store.recipes.length && store.model !== config.embeddingModel) {
    console.warn(
      `[rag] il file è stato creato con "${store.model}" ma il modello attuale è ` +
        `"${config.embeddingModel}": rifare l'ingest, altrimenti la ricerca non è affidabile.`,
    );
  }
  return store;
}

async function persist() {
  await fs.mkdir(path.dirname(RAG_FILE), { recursive: true });
  const tmp = RAG_FILE + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(store), 'utf8');
  await fs.rename(tmp, RAG_FILE);
}

export async function count() {
  return (await load()).recipes.length;
}

export async function hasRecipe(id) {
  return (await load()).recipes.some((recipe) => recipe.id === id);
}

export async function getRecipe(id) {
  return (await load()).recipes.find((recipe) => recipe.id === id) ?? null;
}

/** Inserisce o aggiorna i documenti (la chiave è l'id della ricetta). */
export async function upsert(documents) {
  const { recipes } = await load();
  for (const doc of documents) {
    const index = recipes.findIndex((recipe) => recipe.id === doc.id);
    if (index >= 0) recipes[index] = doc;
    else recipes.push(doc);
  }
  store.model = config.embeddingModel;
  await persist();
  return recipes.length;
}

/** Elimina i documenti con questi id. Ritorna il numero di ricette rimaste. */
export async function remove(ids) {
  const toRemove = new Set(ids);
  const before = (await load()).recipes.length;
  store.recipes = store.recipes.filter((recipe) => !toRemove.has(recipe.id));
  if (store.recipes.length !== before) await persist();
  return store.recipes.length;
}

// I vettori sono normalizzati: il prodotto scalare coincide con la somiglianza del coseno.
function similarity(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

/**
 * Ricerca semantica: le `k` ricette più vicine al vettore della domanda,
 * tra quelle che superano il filtro e la soglia minima di somiglianza.
 */
export async function search(queryVector, { k = 4, filter = () => true } = {}) {
  const { recipes } = await load();
  return recipes
    .filter(filter)
    .map((recipe) => ({ recipe, score: similarity(queryVector, recipe.embedding) }))
    .filter((hit) => hit.score >= config.ragMinScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
