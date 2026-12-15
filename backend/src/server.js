import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { Anthropic } from './llm/client.js';
import { loadChat, runChatTurn } from './llm/agent.js';
import { getProfile, isValidId, listSessions, resetUser } from './memory/store.js';
import { ingestRecipes } from './rag/ingest.js';
import { count } from './rag/vectorStore.js';
import { warmUp } from './rag/embeddings.js';
import { SpoonacularError } from './rag/spoonacular.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '50kb' }));

/** Traduce gli errori del servizio AI in una risposta HTTP comprensibile. */
function sendError(res, err) {
  if (err instanceof SpoonacularError) return res.status(502).json({ error: err.message });
  if (err instanceof Anthropic.AuthenticationError) {
    return res.status(503).json({
      error: 'Chiave Claude mancante o non valida: controlla ANTHROPIC_API_KEY.',
    });
  }
  if (err instanceof Anthropic.RateLimitError) {
    return res.status(429).json({ error: 'Troppe richieste in questo momento, riprova tra poco.' });
  }
  if (err instanceof Anthropic.APIError) {
    return res.status(502).json({ error: `Errore del servizio AI (${err.status ?? 'rete'}).` });
  }
  // Di solito: chiave API assente all'avvio del client.
  res.status(500).json({ error: 'Errore interno. Verifica che ANTHROPIC_API_KEY sia impostata.' });
}

app.get('/api/health', async (_req, res) => {
  res.json({
    ok: true,
    model: config.model,
    recipesInRag: await count(),
    keys: {
      anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
      spoonacular: Boolean(config.spoonacularKey),
    },
  });
});

// ---------- Chat ----------
// { userId, sessionId, message } -> { reply, recipes, profile }
app.post('/api/chat', async (req, res) => {
  const { userId, sessionId, message } = req.body ?? {};

  if (!isValidId(userId) || !isValidId(sessionId)) {
    return res.status(400).json({ error: 'userId o sessionId non validi.' });
  }
  if (typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'Il messaggio è vuoto.' });
  }
  if (message.length > 2000) {
    return res.status(400).json({ error: 'Il messaggio è troppo lungo (max 2000 caratteri).' });
  }

  try {
    res.json(await runChatTurn({ userId, sessionId, userText: message.trim() }));
  } catch (err) {
    console.error('[chat]', err);
    sendError(res, err);
  }
});

// ---------- Conversazioni salvate ----------
// Elenco delle chat dell'utente, dalla più recente.
app.get('/api/sessions/:userId', async (req, res) => {
  if (!isValidId(req.params.userId)) return res.status(400).json({ error: 'userId non valido.' });
  res.json({ sessions: await listSessions(req.params.userId) });
});

// Una chat completa, con le schede mostrate a ogni risposta: serve a riaprirla.
app.get('/api/sessions/:userId/:sessionId', async (req, res) => {
  const { userId, sessionId } = req.params;
  if (!isValidId(userId) || !isValidId(sessionId)) {
    return res.status(400).json({ error: 'userId o sessionId non validi.' });
  }
  const chat = await loadChat(userId, sessionId);
  if (!chat) return res.status(404).json({ error: 'Chat non trovata.' });
  res.json(chat);
});

// ---------- RAG: integrazione con Spoonacular ----------
// Scarica ricette da Spoonacular, genera frase ed embedding e le inserisce nella RAG.
// { query?, number?, offset?, force? } -> { fetched, added, skipped, total }
app.post('/api/rag/ingest', async (req, res) => {
  // Consuma quota Spoonacular e chiamate all'LLM: online serve la password.
  if (config.adminToken) {
    if (req.get('x-admin-token') !== config.adminToken) {
      return res.status(401).json({ error: 'Token di amministrazione mancante o errato.' });
    }
  } else if (config.isProduction) {
    return res.status(403).json({ error: 'Ingest disattivato: ADMIN_TOKEN non configurato.' });
  }

  const { query, number, offset, force } = req.body ?? {};
  try {
    const result = await ingestRecipes({
      query: typeof query === 'string' ? query.slice(0, 100) : undefined,
      number: Math.min(50, Math.max(1, Number(number) || 20)),
      offset: Math.max(0, Number(offset) || 0),
      force: force === true,
    });
    res.json(result);
  } catch (err) {
    console.error('[ingest]', err);
    sendError(res, err);
  }
});

// ---------- Memoria a lungo termine ----------
app.get('/api/memory/:userId', async (req, res) => {
  if (!isValidId(req.params.userId)) return res.status(400).json({ error: 'userId non valido.' });
  res.json({ profile: await getProfile(req.params.userId) });
});

app.delete('/api/memory/:userId', async (req, res) => {
  if (!isValidId(req.params.userId)) return res.status(400).json({ error: 'userId non valido.' });
  await resetUser(req.params.userId);
  res.json({ ok: true });
});

// ---------- Front end ----------
// In produzione lo stesso server distribuisce anche la UI compilata (frontend/dist):
// un solo servizio da pubblicare e nessun problema di CORS.
const here = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(here, '../../frontend/dist');
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.use(express.static(distDir));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(distDir, 'index.html')));
}

app.listen(config.port, async () => {
  console.log(`Server in ascolto su http://localhost:${config.port}`);
  if (!process.env.ANTHROPIC_API_KEY) console.warn('ATTENZIONE: ANTHROPIC_API_KEY non impostata.');

  const recipes = await count();
  console.log(`RAG: ${recipes} ricette nel database.`);
  if (!recipes) console.warn('ATTENZIONE: RAG vuota, eseguire "npm run ingest".');

  // Il modello di embedding viene caricato subito, così la prima ricerca è rapida.
  warmUp()
    .then(() => console.log('Modello di embedding pronto.'))
    .catch((err) => console.error('Modello di embedding non caricato:', err.message));
});
