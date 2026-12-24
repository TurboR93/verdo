// Sistema di memoria, su due livelli:
//
//  1. CONVERSAZIONI (per sessione): tutti i messaggi della chat, con le schede
//     mostrate a ogni risposta, così la chat si può riaprire e rileggere. All'LLM
//     arrivano solo gli ultimi messaggi e le ricette mostrate di recente.
//  2. LUNGO TERMINE (per utente): il profilo con gusti, intolleranze e vincoli.
//     Sopravvive tra una chat e l'altra e viene aggiornato dall'LLM tramite il
//     tool update_user_profile.
//
// Qui ci sono le regole; dove finiscono i dati lo decide #memory-storage (vedi
// "imports" in package.json): in locale un file JSON (storage/memoryFile.js),
// online il database D1 di Cloudflare (cloudflare/memoryStorage.js).

import { readUser, removeUser, writeUser } from '#memory-storage';
import { config } from '../config.js';

const MAX_SESSIONS_PER_USER = 30;
// Tetto di sicurezza per il file: una chat reale non ci arriva quasi mai.
const MAX_MESSAGES_PER_SESSION = 500;
const MAX_RECENT_RECIPES = 15;
const TITLE_LENGTH = 60;
const MAX_LIST_ITEMS = 30;

const LIST_FIELDS = [
  'intolerances',
  'dislikedIngredients',
  'likedIngredients',
  'favoriteCuisines',
  'notes',
];

const emptyProfile = () => ({
  diet: null, // 'vegan' | 'vegetarian' | null (non ancora dichiarata)
  intolerances: [],
  dislikedIngredients: [],
  likedIngredients: [],
  favoriteCuisines: [],
  notes: [],
});

// Gli id arrivano dal browser e diventano chiavi di un oggetto: vanno validati.
export const isValidId = (id) => typeof id === 'string' && /^[a-zA-Z0-9-]{8,64}$/.test(id);

// Gli oggetti letti dal JSON ereditano da Object.prototype: un id come "toString"
// supera isValidId ma non deve mai restituire un metodo al posto di una chat.
const own = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined);

/** I dati dell'utente: { profile, sessions }. Un utente nuovo parte vuoto. */
const getUser = async (userId) =>
  (await readUser(userId)) ?? { profile: emptyProfile(), sessions: {} };

function getSession(user, sessionId) {
  if (!own(user.sessions, sessionId)) {
    const now = Date.now();
    user.sessions[sessionId] = { messages: [], recentRecipes: [], createdAt: now, updatedAt: now };
  }
  return user.sessions[sessionId];
}

/** La sessione se esiste, senza crearla (per le sole letture). */
async function findSession(userId, sessionId) {
  const user = await readUser(userId);
  return (user && own(user.sessions, sessionId)) ?? null;
}

// ---------- Memoria a lungo termine: profilo ----------

export async function getProfile(userId) {
  return (await getUser(userId)).profile;
}

const clean = (value) =>
  typeof value === 'string' ? value.trim().toLowerCase().slice(0, 120) : '';

const cleanList = (list) => (Array.isArray(list) ? list.map(clean).filter(Boolean) : []);

/**
 * Aggiorna il profilo. `changes` può contenere:
 *  - diet: 'vegan' | 'vegetarian'
 *  - una lista per ciascun campo di LIST_FIELDS (voci da aggiungere)
 *  - remove: voci da eliminare da qualunque lista
 */
export async function updateProfile(userId, changes = {}) {
  const user = await getUser(userId);
  const { profile } = user;

  if (changes.diet === 'vegan' || changes.diet === 'vegetarian') {
    profile.diet = changes.diet;
  }

  for (const field of LIST_FIELDS) {
    const merged = new Set([...profile[field], ...cleanList(changes[field])]);
    profile[field] = [...merged].slice(-MAX_LIST_ITEMS);
  }

  const toRemove = new Set(cleanList(changes.remove));
  if (toRemove.size) {
    for (const field of LIST_FIELDS) {
      profile[field] = profile[field].filter((item) => !toRemove.has(item));
    }
  }

  await writeUser(userId, user);
  return profile;
}

export async function resetUser(userId) {
  await removeUser(userId);
}

// ---------- Conversazioni ----------

/** Ultimi messaggi della sessione da passare all'LLM, nel formato { role, text }. */
export async function getHistory(userId, sessionId) {
  const session = await findSession(userId, sessionId);
  let history = (session?.messages ?? [])
    .slice(-config.historyWindow)
    .map(({ role, text }) => ({ role, text }));
  // La cronologia inviata all'LLM deve iniziare con un messaggio dell'utente.
  while (history.length && history[0].role !== 'user') history = history.slice(1);
  return history;
}

export async function getRecentRecipes(userId, sessionId) {
  return (await findSession(userId, sessionId))?.recentRecipes ?? [];
}

/** Titolo della chat: il primo messaggio dell'utente, accorciato. */
export const makeTitle = (text = '') => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > TITLE_LENGTH ? line.slice(0, TITLE_LENGTH - 1).trimEnd() + '…' : line;
};

// Le sessioni salvate prima del titolo lo ricavano dal primo messaggio.
const titleOf = (session) =>
  session.title || makeTitle(session.messages.find((m) => m.role === 'user')?.text) || 'Chat';

/**
 * Registra uno scambio completo (domanda + risposta) e le ricette mostrate.
 * `askedAt` è il momento in cui è arrivata la domanda (di default: adesso).
 */
export async function saveTurn(
  userId,
  sessionId,
  { userText, assistantText, recipes = [], askedAt = Date.now() },
) {
  const user = await getUser(userId);
  const session = getSession(user, sessionId);
  const recipeIds = recipes.map((r) => r.id);

  session.title ||= makeTitle(userText);
  session.messages.push(
    { role: 'user', text: userText, at: askedAt },
    { role: 'assistant', text: assistantText, at: Date.now(), ...(recipeIds.length && { recipeIds }) },
  );
  session.messages = session.messages.slice(-MAX_MESSAGES_PER_SESSION);

  const seen = new Set(recipeIds);
  session.recentRecipes = [
    ...session.recentRecipes.filter((r) => !seen.has(r.id)),
    ...recipes.map(({ id, title }) => ({ id, title })),
  ].slice(-MAX_RECENT_RECIPES);

  session.updatedAt = Date.now();

  // Si tengono solo le sessioni più recenti di ogni utente.
  const ids = Object.keys(user.sessions).sort(
    (a, b) => user.sessions[b].updatedAt - user.sessions[a].updatedAt,
  );
  for (const old of ids.slice(MAX_SESSIONS_PER_USER)) delete user.sessions[old];

  await writeUser(userId, user);
}

/** Le chat dell'utente, dalla più recente: { id, title, createdAt, updatedAt, messageCount }. */
export async function listSessions(userId) {
  const user = await readUser(userId);
  if (!user) return [];
  return Object.entries(user.sessions)
    .filter(([, session]) => session.messages.length)
    .map(([id, session]) => ({
      id,
      title: titleOf(session),
      createdAt: session.createdAt ?? session.updatedAt,
      updatedAt: session.updatedAt,
      messageCount: session.messages.length,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Una chat completa, per riaprirla: { id, title, createdAt, updatedAt, messages }.
 * Ogni messaggio è { role, text, at, recipeIds }. Null se la chat non esiste.
 */
export async function getConversation(userId, sessionId) {
  const session = await findSession(userId, sessionId);
  if (!session?.messages.length) return null;
  return {
    id: sessionId,
    title: titleOf(session),
    createdAt: session.createdAt ?? session.updatedAt,
    updatedAt: session.updatedAt,
    messages: session.messages.map(({ role, text, at, recipeIds }) => ({
      role,
      text,
      at: at ?? null,
      recipeIds: recipeIds ?? [],
    })),
  };
}
