// Gli endpoint /api, senza legami con il server che li pubblica: in locale li monta
// Express (server.js), online una funzione di Cloudflare (functions/api/[[path]].js).
// Ogni handler riceve { params, body, header } e ritorna { status?, data }.

import { config } from './config.js';
import { Anthropic } from './llm/client.js';
import { loadChat, runChatTurn } from './llm/agent.js';
import { getProfile, isValidId, listSessions, resetUser } from './memory/store.js';
import { ingestRecipes } from './rag/ingest.js';
import { count } from './rag/vectorStore.js';
import { SpoonacularError } from './rag/spoonacular.js';

const fail = (status, error) => ({ status, data: { error } });

/** Traduce gli errori del servizio AI in una risposta HTTP comprensibile. */
function fromError(err) {
  if (err instanceof SpoonacularError) return fail(502, err.message);
  if (err instanceof Anthropic.AuthenticationError) {
    return fail(503, 'Chiave Claude mancante o non valida: controlla ANTHROPIC_API_KEY.');
  }
  if (err instanceof Anthropic.RateLimitError) {
    return fail(429, 'Troppe richieste in questo momento, riprova tra poco.');
  }
  if (err instanceof Anthropic.APIError) {
    return fail(502, `Errore del servizio AI (${err.status ?? 'rete'}).`);
  }
  // Di solito: chiave API assente all'avvio del client.
  return fail(500, 'Errore interno. Verifica che ANTHROPIC_API_KEY sia impostata.');
}

async function health() {
  return {
    data: {
      ok: true,
      model: config.model,
      recipesInRag: await count(),
      keys: {
        anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
        spoonacular: Boolean(config.spoonacularKey),
      },
    },
  };
}

// ---------- Chat ----------
// { userId, sessionId, message } -> { reply, recipes, profile }
async function chat({ body }) {
  const { userId, sessionId, message } = body ?? {};

  if (!isValidId(userId) || !isValidId(sessionId)) {
    return fail(400, 'userId o sessionId non validi.');
  }
  if (typeof message !== 'string' || !message.trim()) return fail(400, 'Il messaggio è vuoto.');
  if (message.length > 2000) {
    return fail(400, 'Il messaggio è troppo lungo (max 2000 caratteri).');
  }

  try {
    return { data: await runChatTurn({ userId, sessionId, userText: message.trim() }) };
  } catch (err) {
    console.error('[chat]', err);
    return fromError(err);
  }
}

// ---------- Conversazioni salvate ----------
// Elenco delle chat dell'utente, dalla più recente.
async function sessions({ params: { userId } }) {
  if (!isValidId(userId)) return fail(400, 'userId non valido.');
  return { data: { sessions: await listSessions(userId) } };
}

// Una chat completa, con le schede mostrate a ogni risposta: serve a riaprirla.
async function session({ params: { userId, sessionId } }) {
  if (!isValidId(userId) || !isValidId(sessionId)) {
    return fail(400, 'userId o sessionId non validi.');
  }
  const saved = await loadChat(userId, sessionId);
  return saved ? { data: saved } : fail(404, 'Chat non trovata.');
}

// ---------- RAG: integrazione con Spoonacular ----------
// Scarica ricette da Spoonacular, genera frase ed embedding e le inserisce nella RAG.
// { query?, number?, offset?, force? } -> { fetched, added, skipped, total }
async function ingest({ body, header }) {
  // Consuma quota Spoonacular e chiamate all'LLM: online serve la password.
  if (config.adminToken) {
    if (header('x-admin-token') !== config.adminToken) {
      return fail(401, 'Token di amministrazione mancante o errato.');
    }
  } else if (config.isProduction) {
    return fail(403, 'Ingest disattivato: ADMIN_TOKEN non configurato.');
  }

  const { query, number, offset, force } = body ?? {};
  try {
    const result = await ingestRecipes({
      query: typeof query === 'string' ? query.slice(0, 100) : undefined,
      number: Math.min(50, Math.max(1, Number(number) || 20)),
      offset: Math.max(0, Number(offset) || 0),
      force: force === true,
    });
    return { data: result };
  } catch (err) {
    console.error('[ingest]', err);
    return fromError(err);
  }
}

// ---------- Memoria a lungo termine ----------
async function profile({ params: { userId } }) {
  if (!isValidId(userId)) return fail(400, 'userId non valido.');
  return { data: { profile: await getProfile(userId) } };
}

async function forget({ params: { userId } }) {
  if (!isValidId(userId)) return fail(400, 'userId non valido.');
  await resetUser(userId);
  return { data: { ok: true } };
}

export const routes = [
  // Online ci si arriva solo con la password giusta (cloudflare/access.js); in locale è libero.
  { method: 'GET', path: '/api/access', handler: async () => ({ data: { ok: true } }) },
  { method: 'GET', path: '/api/health', handler: health },
  { method: 'POST', path: '/api/chat', handler: chat },
  { method: 'GET', path: '/api/sessions/:userId', handler: sessions },
  { method: 'GET', path: '/api/sessions/:userId/:sessionId', handler: session },
  { method: 'POST', path: '/api/rag/ingest', handler: ingest },
  { method: 'GET', path: '/api/memory/:userId', handler: profile },
  { method: 'DELETE', path: '/api/memory/:userId', handler: forget },
];
