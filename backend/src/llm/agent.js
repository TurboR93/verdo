// Il cuore dell'integrazione AI: un turno di conversazione con l'LLM.
//
// Flusso di un messaggio dell'utente:
//   1. si recupera la memoria (cronologia breve + profilo a lungo termine);
//   2. si chiama il modello passandogli system prompt, cronologia e i tool;
//   3. se il modello risponde con testo, il turno è finito;
//      se chiede un tool (es. search_recipes), lo eseguiamo, gli restituiamo
//      il risultato e torniamo al punto 2;
//   4. si salva lo scambio in memoria.

import { config } from '../config.js';
import { getClient } from './client.js';
import { SYSTEM_PROMPT } from './systemPrompt.js';
import { TOOLS, executeTool, toCard } from '../rag/tools.js';
import { getRecipe } from '../rag/vectorStore.js';
import {
  getConversation,
  getHistory,
  getProfile,
  getRecentRecipes,
  saveTurn,
} from '../memory/store.js';

const LABELS = {
  intolerances: 'Intolleranze/allergie',
  dislikedIngredients: 'Ingredienti sgraditi',
  likedIngredients: 'Ingredienti graditi',
  favoriteCuisines: 'Cucine preferite',
  notes: 'Note',
};

/** Blocco di memoria inserito prima del messaggio dell'utente. */
function buildMemoryBlock(profile, recentRecipes) {
  const lines = [];
  if (profile.diet) lines.push(`Dieta: ${profile.diet}`);
  for (const [field, label] of Object.entries(LABELS)) {
    if (profile[field]?.length) lines.push(`${label}: ${profile[field].join(', ')}`);
  }
  if (!lines.length) lines.push('Nessuna preferenza salvata finora.');

  if (recentRecipes.length) {
    lines.push('Ricette mostrate di recente in questa chat:');
    for (const recipe of recentRecipes) lines.push(`- [id ${recipe.id}] ${recipe.title}`);
  }

  return `<memoria>\n${lines.join('\n')}\n</memoria>`;
}

const MAX_CARDS = 6;
const CARDS_TAG = /<schede>([\s\S]*?)(?:<\/schede>|$)/gi;

/**
 * Il modello chiude le risposte che propongono ricette con una riga
 * "<schede>id, id</schede>" (vedi il system prompt). Qui la riga viene tolta dal
 * testo e se ne leggono gli id, nell'ordine in cui il modello li ha scritti.
 * `ids` è null se la riga manca, [] se è vuota.
 */
export function extractCardIds(text) {
  let ids = null;
  const clean = text.replace(CARDS_TAG, (_match, inner) => {
    ids = (inner.match(/\d+/g) ?? []).map(Number);
    return '';
  });
  return { text: clean.trim(), ids };
}

/**
 * Le schede da mostrare: quelle indicate dal modello, purché siano ricette viste in
 * questa chat (trovate in questo turno o mostrate di recente). Se il modello ha
 * dimenticato la riga <schede>, si ripiega su tutte le ricette trovate nel turno.
 */
async function pickCards(ids, recipesFound, recentRecipes) {
  if (ids === null) {
    if (recipesFound.length) console.warn('[schede] riga <schede> assente: mostro tutte le ricette trovate');
    return [...new Map(recipesFound.map((r) => [r.id, r])).values()].slice(0, MAX_CARDS);
  }
  const allowed = new Set([...recipesFound, ...recentRecipes].map((r) => r.id));
  const chosen = [...new Set(ids)].filter((id) => allowed.has(id)).slice(0, MAX_CARDS);
  const recipes = await Promise.all(chosen.map((id) => getRecipe(id)));
  return recipes.filter(Boolean).map(toCard);
}

const textOf = (message) =>
  message.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();

async function callModel(messages) {
  const params = {
    model: config.model,
    max_tokens: 16000,
    system: SYSTEM_PROMPT,
    tools: TOOLS,
    messages,
    output_config: { effort: config.effort },
  };

  if (config.fallbacks) {
    // Se i filtri di sicurezza del modello rifiutano una richiesta, il server
    // la instrada in automatico su un modello di riserva.
    return getClient().beta.messages.create({
      ...params,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
  }
  return getClient().messages.create(params);
}

/**
 * Gestisce un messaggio dell'utente e ritorna { reply, recipes, profile }.
 */
export async function runChatTurn({ userId, sessionId, userText }) {
  const askedAt = Date.now();
  const [history, profile, recentRecipes] = await Promise.all([
    getHistory(userId, sessionId),
    getProfile(userId),
    getRecentRecipes(userId, sessionId),
  ]);

  const messages = [
    ...history.map((m) => ({ role: m.role, content: m.text })),
    {
      role: 'user',
      content: [
        { type: 'text', text: buildMemoryBlock(profile, recentRecipes) },
        { type: 'text', text: userText },
      ],
    },
  ];

  // Contesto condiviso con i tool durante questo turno.
  const ctx = { userId, recipesFound: [] };
  let reply = '';

  for (let i = 0; i < config.maxToolIterations; i++) {
    const response = await callModel(messages);

    if (response.stop_reason === 'refusal') {
      reply = 'Su questo non posso aiutarti, ma se ti va torniamo a parlare di cucina!';
      break;
    }

    const toolUses = response.content.filter((block) => block.type === 'tool_use');

    // Nessun tool richiesto (o risposta troncata): il testo prodotto è la risposta.
    if (response.stop_reason !== 'tool_use' || toolUses.length === 0) {
      reply = textOf(response);
      break;
    }

    // Il modello ha deciso di chiamare uno o più tool.
    // Il suo messaggio va rimesso in cronologia così com'è, senza modifiche.
    messages.push({ role: 'assistant', content: response.content });

    // Uno alla volta, e prima gli aggiornamenti del profilo: un'allergia appena
    // dichiarata deve valere anche per la ricerca chiesta nello stesso momento.
    const isUpdate = (toolUse) => toolUse.name === 'update_user_profile';
    const ordered = [...toolUses.filter(isUpdate), ...toolUses.filter((t) => !isUpdate(t))];
    const results = [];
    for (const toolUse of ordered) {
      console.log(`[tool] ${toolUse.name}`, JSON.stringify(toolUse.input));
      const { content, isError } = await executeTool(toolUse.name, toolUse.input, ctx);
      results.push({
        type: 'tool_result',
        tool_use_id: toolUse.id,
        content,
        ...(isError && { is_error: true }),
      });
    }

    // Tutti i risultati tornano al modello in un unico messaggio.
    messages.push({ role: 'user', content: results });
  }

  // Ricette da mostrare come schede: solo quelle che il modello propone davvero.
  const { text, ids } = extractCardIds(reply);
  reply = text;
  const recipes = await pickCards(ids, ctx.recipesFound, recentRecipes);

  if (!reply) {
    reply = 'Mi sono un po\' perso tra i fornelli: puoi riformulare la richiesta?';
  }

  await saveTurn(userId, sessionId, { userText, assistantText: reply, recipes, askedAt });

  return {
    reply,
    recipes,
    profile: await getProfile(userId),
  };
}

/**
 * Una chat salvata, pronta per l'interfaccia: i messaggi con le schede ricostruite
 * dal database delle ricette. Null se la chat non esiste.
 */
export async function loadChat(userId, sessionId) {
  const chat = await getConversation(userId, sessionId);
  if (!chat) return null;

  const messages = await Promise.all(
    chat.messages.map(async ({ recipeIds, ...message }) => {
      const recipes = (await Promise.all(recipeIds.map((id) => getRecipe(id)))).filter(Boolean);
      return { ...message, recipes: recipes.map(toCard) };
    }),
  );
  return { ...chat, messages };
}
