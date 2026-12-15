// La RAG registrata come function call (tool) dell'LLM.
//
// Qui ci sono due cose:
//  - TOOLS: la descrizione dei tool che viene inviata al modello. È il modello a
//    decidere SE e QUANDO chiamarli: finché la richiesta dell'utente è incompleta
//    continua a conversare, e chiama search_recipes solo quando ha abbastanza dati.
//  - executeTool: il codice che gira sul nostro server quando il modello chiama un tool.

import { embedOne } from './embeddings.js';
import { count, getRecipe, search } from './vectorStore.js';
import { getProfile, updateProfile } from '../memory/store.js';

// Per ogni intolleranza: come riconoscere una ricetta da scartare.
// Glutine e latticini usano i flag di Spoonacular, le altre le parole negli ingredienti.
const INTOLERANCE_RULES = {
  gluten: { test: (recipe) => !recipe.glutenFree },
  dairy: { test: (recipe) => !recipe.dairyFree },
  wheat: { words: ['wheat', 'seitan', 'bulgur', 'couscous', 'farro', 'spelt', 'semolina'] },
  egg: { words: ['egg'] },
  peanut: { words: ['peanut'] },
  sesame: { words: ['sesame', 'tahini'] },
  soy: { words: ['soy', 'soybean', 'tofu', 'tempeh', 'edamame', 'miso', 'tamari'] },
  'tree nut': {
    words: ['almond', 'walnut', 'cashew', 'pecan', 'hazelnut', 'pistachio', 'macadamia', 'pine nut'],
  },
};

const INTOLERANCES = Object.keys(INTOLERANCE_RULES);

const stringList = (description) => ({
  type: 'array',
  items: { type: 'string' },
  description,
});

export const TOOLS = [
  {
    name: 'search_recipes',
    description:
      'Ricerca semantica nel database di ricette plant-based (RAG). Chiamalo solo quando la ' +
      "richiesta dell'utente è abbastanza chiara da produrre risultati pertinenti; se è " +
      'ancora vaga, fai prima una domanda. Le intolleranze e gli ingredienti sgraditi ' +
      'salvati nel profilo vengono esclusi in automatico dal server.',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Descrizione IN INGLESE del piatto cercato, in una frase ricca di significato: ' +
            'tipo di piatto, ingredienti, sapori, occasione. Esempio: "quick creamy chickpea ' +
            'curry with coconut milk for a weeknight dinner".',
        },
        max_ready_time: {
          type: 'integer',
          description:
            'Tempo massimo di preparazione, in minuti. Le ricette senza tempo indicato ' +
            '(readyInMinutes vuoto) non vengono escluse: valuta tu da titolo e ingredienti ' +
            'se sono compatibili.',
        },
        exclude_ingredients: stringList(
          'Ingredienti da evitare in questa ricerca, in inglese al singolare. Esempio: ["mushroom"].',
        ),
        number: {
          type: 'integer',
          description: 'Quante ricette restituire, da 1 a 6. Predefinito: 4.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_recipe_details',
    description:
      'Restituisce la scheda completa di una ricetta del database, con ingredienti e ' +
      "procedimento. Usalo quando l'utente ha scelto una ricetta e vuole sapere come prepararla.",
    input_schema: {
      type: 'object',
      properties: {
        recipe_id: {
          type: 'integer',
          description: 'Id della ricetta, preso da una ricerca o dalla memoria.',
        },
      },
      required: ['recipe_id'],
    },
  },
  {
    name: 'update_user_profile',
    description:
      "Salva nella memoria a lungo termine un'informazione stabile sull'utente (allergie, " +
      'gusti, cucine preferite, vincoli abituali), così da ricordarla nelle prossime ' +
      'conversazioni. Non usarlo per le richieste del momento. Le voci vanno scritte in ' +
      'inglese al singolare, tranne "notes" che è testo libero in italiano.',
    input_schema: {
      type: 'object',
      properties: {
        diet: { type: 'string', enum: ['vegan', 'vegetarian'] },
        intolerances: {
          type: 'array',
          items: { type: 'string', enum: INTOLERANCES },
          description: 'Intolleranze o allergie da aggiungere.',
        },
        disliked_ingredients: stringList('Ingredienti che non piacciono, da aggiungere.'),
        liked_ingredients: stringList('Ingredienti che piacciono, da aggiungere.'),
        favorite_cuisines: stringList('Cucine preferite, da aggiungere.'),
        notes: stringList(
          'Altri fatti utili in italiano, es. "cucina per due", "poco tempo la sera".',
        ),
        remove: stringList(
          "Voci da eliminare dal profilo perché l'utente le ha corrette o ritirate.",
        ),
      },
    },
  },
];

// ---------- Esecuzione ----------

class ToolError extends Error {}

/** Dati di una ricetta che servono al front end per disegnarne la scheda. */
export const toCard = (recipe) => ({
  id: recipe.id,
  title: recipe.title,
  image: recipe.image,
  sourceUrl: recipe.sourceUrl,
  readyInMinutes: recipe.readyInMinutes,
  servings: recipe.servings,
  glutenFree: recipe.glutenFree,
});

const toList = (value) =>
  Array.isArray(value)
    ? value.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim().toLowerCase())
    : [];

const toInt = (value, min, max, fallback) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Una parola da evitare, anche al plurale: "egg" trova "eggs" ma non "eggplant",
// "wheat" non trova "buckwheat", "berry" trova "berries".
function wordPattern(word) {
  const escaped = escapeRegExp(word);
  if (/[^aeiou]y$/.test(word)) return `${escaped}|${escapeRegExp(word.slice(0, -1))}ies`;
  return `${escaped}(?:e?s)?`;
}

// Stesso ingrediente, nomi diversi (inglese americano e britannico): le ricette di
// Spoonacular usano entrambi, quindi escludere "coriander" deve escludere anche "cilantro".
const SYNONYM_GROUPS = [
  ['coriander', 'cilantro'],
  ['eggplant', 'aubergine'],
  ['zucchini', 'courgette'],
  ['chickpea', 'garbanzo'],
  ['scallion', 'spring onion', 'green onion'],
  ['arugula', 'rocket'],
  ['bell pepper', 'capsicum'],
];
const SYNONYMS = new Map(SYNONYM_GROUPS.flatMap((group) => group.map((word) => [word, group])));

const withSynonyms = (words) => [
  ...new Set(words.flatMap((word) => SYNONYMS.get(word.toLowerCase()) ?? [word])),
];

/** Espressione che riconosce una qualunque delle parole (o un sinonimo), come parola intera. */
export function bannedWordsRegExp(words) {
  if (!words.length) return null;
  return new RegExp(`\\b(?:${withSynonyms(words).map(wordPattern).join('|')})\\b`, 'i');
}

/** Costruisce il filtro sui metadati: tempo, intolleranze, ingredienti esclusi. */
function buildFilter({ maxReadyTime, intolerances, excluded }) {
  const banned = bannedWordsRegExp([
    ...excluded,
    ...intolerances.flatMap((name) => INTOLERANCE_RULES[name]?.words ?? []),
  ]);
  const flagTests = intolerances.map((name) => INTOLERANCE_RULES[name]?.test).filter(Boolean);

  return (recipe) => {
    if (maxReadyTime && recipe.readyInMinutes && recipe.readyInMinutes > maxReadyTime) return false;
    if (flagTests.some((test) => test(recipe))) return false;
    if (banned && banned.test(`${recipe.title} ${recipe.ingredients.join(' ')}`)) return false;
    return true;
  };
}

async function runSearch(input, ctx) {
  if (typeof input.query !== 'string' || !input.query.trim()) {
    throw new ToolError('Parametro "query" mancante.');
  }
  if ((await count()) === 0) {
    throw new ToolError(
      'Il database delle ricette è vuoto: va eseguito l\'ingest (npm run ingest) prima di cercare.',
    );
  }

  // La memoria entra nella ricerca: allergie e ingredienti sgraditi valgono sempre.
  const profile = await getProfile(ctx.userId);
  const intolerances = profile.intolerances.filter((name) => INTOLERANCES.includes(name));
  const excluded = [
    ...new Set([...toList(input.exclude_ingredients), ...profile.dislikedIngredients]),
  ];
  const maxReadyTime = input.max_ready_time ? toInt(input.max_ready_time, 5, 600, null) : null;

  // Retrieval: la domanda diventa un vettore e si cercano le ricette più vicine.
  const queryVector = await embedOne(input.query.trim().slice(0, 400));
  const hits = await search(queryVector, {
    k: toInt(input.number, 1, 6, 4),
    filter: buildFilter({ maxReadyTime, intolerances, excluded }),
  });

  // Le ricette trovate vengono messe da parte: il front end ne mostra come schede
  // quelle che il modello propone davvero (vedi la riga <schede> in agent.js).
  ctx.recipesFound.push(...hits.map(({ recipe }) => toCard(recipe)));

  return {
    applied_filters: { intolerances, exclude_ingredients: excluded, max_ready_time: maxReadyTime },
    recipes: hits.map(({ recipe, score }) => ({
      id: recipe.id,
      title: recipe.title,
      relevance: Math.round(score * 100) / 100,
      phrase: recipe.phrase,
      summary: recipe.summary,
      tags: recipe.tags,
      readyInMinutes: recipe.readyInMinutes,
      servings: recipe.servings,
      ingredients: recipe.ingredients,
    })),
  };
}

async function runDetails(input, ctx) {
  const recipe = await getRecipe(toInt(input.recipe_id, 1, Number.MAX_SAFE_INTEGER, 0));
  if (!recipe) throw new ToolError('Nessuna ricetta con questo id nel database.');
  ctx.recipesFound.push(toCard(recipe));
  const { embedding, image, ...details } = recipe;
  return details;
}

async function runUpdateProfile(input, ctx) {
  const profile = await updateProfile(ctx.userId, {
    diet: input.diet,
    intolerances: toList(input.intolerances).filter((name) => INTOLERANCES.includes(name)),
    dislikedIngredients: toList(input.disliked_ingredients),
    likedIngredients: toList(input.liked_ingredients),
    favoriteCuisines: toList(input.favorite_cuisines),
    notes: toList(input.notes),
    remove: toList(input.remove),
  });
  return { saved: true, profile };
}

const HANDLERS = {
  search_recipes: runSearch,
  get_recipe_details: runDetails,
  update_user_profile: runUpdateProfile,
};

/**
 * Esegue un tool chiamato dal modello.
 * Ritorna sempre { content, isError }: un errore non interrompe la chat, viene
 * riferito al modello che lo spiegherà all'utente con parole sue.
 */
export async function executeTool(name, input, ctx) {
  const handler = HANDLERS[name];
  if (!handler) return { content: `Tool sconosciuto: ${name}`, isError: true };

  try {
    const result = await handler(input && typeof input === 'object' ? input : {}, ctx);
    return { content: JSON.stringify(result), isError: false };
  } catch (err) {
    if (!(err instanceof ToolError)) console.error(`[tool ${name}]`, err);
    const message = err instanceof ToolError ? err.message : 'Errore interno del tool.';
    return { content: message, isError: true };
  }
}
