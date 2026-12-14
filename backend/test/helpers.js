// Strumenti comuni ai test.
//
// Ogni file di test gira in un processo a sé (node --test) e chiama isolateEnv()
// PRIMA di importare il codice del backend: così usa file di dati temporanei e
// nessuna chiave vera. dotenv non sovrascrive le variabili già impostate, quindi
// le chiavi di backend/.env non vengono lette e nessun test può spendere crediti
// Claude o quota Spoonacular.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

export function isolateEnv(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdo-test-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  Object.assign(process.env, {
    RAG_FILE: path.join(dir, 'recipes.json'),
    MEMORY_FILE: path.join(dir, 'memory.json'),
    ANTHROPIC_API_KEY: 'chiave-di-test-non-valida',
    ANTHROPIC_AUTH_TOKEN: '',
    // Porta chiusa: anche per errore, nessuna richiesta può arrivare all'API vera.
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
    SPOONACULAR_API_KEY: '',
    ADMIN_TOKEN: '',
    NODE_ENV: 'test',
    ...extra,
  });
  return dir;
}

/** Una porta TCP libera sulla macchina. */
export const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

// Ricette di prova, inventate per i test (non vengono da Spoonacular).
const base = { sourceUrl: 'https://example.com/ricetta', image: 'https://example.com/foto.jpg', servings: 2, instructions: ['Step 1.', 'Step 2.'] };
export const RECIPES = [
  { id: 1, title: 'Chickpea Coconut Curry', phrase: 'Creamy, mildly spiced Indian curry with chickpeas simmered in coconut milk, a cozy weeknight dinner.', tags: ['main course', 'indian', 'vegan'], ingredients: ['1 can chickpeas', '1 can coconut milk', '1 onion', 'garam masala'], readyInMinutes: 30, glutenFree: true, dairyFree: true },
  { id: 2, title: 'Mushroom Risotto', phrase: 'Earthy, silky Italian rice slowly stirred with mushrooms and white wine.', tags: ['main course', 'italian', 'vegan'], ingredients: ['arborio rice', '300 g mushrooms', 'white wine', 'vegetable broth'], readyInMinutes: 50, glutenFree: true, dairyFree: true },
  { id: 3, title: 'Peanut Noodle Salad', phrase: 'Cold, crunchy noodles tossed in a tangy peanut sauce, perfect for a summer lunch.', tags: ['salad', 'asian', 'vegan'], ingredients: ['wheat noodles', 'peanut butter', 'soy sauce', 'cucumber'], readyInMinutes: 20, glutenFree: false, dairyFree: true },
  { id: 4, title: 'Lentil Soup', phrase: 'Hearty, warming red lentil soup with cumin and lemon, a comforting winter bowl.', tags: ['soup', 'middle eastern', 'vegan'], ingredients: ['red lentils', 'carrot', 'cumin', 'lemon'], readyInMinutes: 40, glutenFree: true, dairyFree: true },
  { id: 5, title: 'Chocolate Avocado Mousse', phrase: 'Rich, velvety chocolate dessert made silky with ripe avocado, no dairy needed.', tags: ['dessert', 'vegan', 'gluten free'], ingredients: ['2 avocado', 'cocoa powder', 'maple syrup', 'almond milk'], readyInMinutes: 10, glutenFree: true, dairyFree: true },
  { id: 6, title: 'Tofu Scramble', phrase: 'Savory, fluffy breakfast scramble of tofu with turmeric and spinach.', tags: ['breakfast', 'vegan'], ingredients: ['firm tofu', 'turmeric', 'spinach', 'nutritional yeast'], readyInMinutes: 15, glutenFree: true, dairyFree: true },
  { id: 7, title: 'Black Bean Burger', phrase: 'Smoky, juicy black bean patties for a casual barbecue.', tags: ['main course', 'american', 'vegan'], ingredients: ['black beans', 'breadcrumbs', 'smoked paprika', 'burger buns'], readyInMinutes: 35, glutenFree: false, dairyFree: true },
  { id: 8, title: 'Quick Chickpea Pasta', phrase: 'Fast garlicky pasta with crispy chickpeas and lemon, ready in no time.', tags: ['main course', 'italian', 'vegan'], ingredients: ['wheat pasta', 'chickpeas', 'garlic', 'lemon'], readyInMinutes: 20, glutenFree: false, dairyFree: true },
  { id: 9, title: 'Overnight Oats', phrase: 'Creamy, no-cook oats soaked overnight in oat milk with berries, an easy breakfast.', tags: ['breakfast', 'vegan'], ingredients: ['rolled oats', 'oat milk', 'chia seeds', 'mixed berries'], readyInMinutes: null, glutenFree: false, dairyFree: true },
].map((recipe) => ({ ...base, ...recipe, summary: recipe.phrase }));

/** Popola la RAG temporanea con le ricette di prova, con embedding veri. */
export async function seedRag() {
  const { embed, warmUp } = await import('../src/rag/embeddings.js');
  const { upsert } = await import('../src/rag/vectorStore.js');
  // Al primo giro il modello si scarica (circa 25 MB) e il download a volte cade:
  // si riprova come fa il server.
  try {
    await warmUp({ attempts: 5 });
  } catch (err) {
    throw new Error(
      `Modello di embedding non disponibile (${err.message}). Serve la rete al primo giro; ` +
        'per scaricarlo a parte: npm run prepare-model --prefix backend',
    );
  }
  const text = (r) => `${r.phrase} ${r.title} Tags: ${r.tags.join(', ')}. Ingredients: ${r.ingredients.join(', ')}.`;
  const vectors = await embed(RECIPES.map(text));
  return upsert(RECIPES.map((recipe, i) => ({ ...recipe, embedding: vectors[i] })));
}
