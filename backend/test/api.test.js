// Gli endpoint HTTP del server vero, avviato su una porta libera con dati temporanei.
// L'API di Claude punta a una porta chiusa e la chiave Spoonacular è vuota: si
// controllano validazioni ed errori senza chiamare nessun servizio esterno.
import { spawn } from 'node:child_process';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, isolateEnv } from './helpers.js';

const dir = isolateEnv();

// Una chat salvata con il formato precedente (senza titolo, orari né schede), più una
// risposta che cita una ricetta non più presente nel database.
const OLD_USER = 'api-old-user-0001';
const OLD_SESSION = 'api-old-session-0001';
fs.writeFileSync(
  path.join(dir, 'memory.json'),
  JSON.stringify({
    users: {
      [OLD_USER]: {
        profile: { diet: null, intolerances: [], dislikedIngredients: [], likedIngredients: [], favoriteCuisines: [], notes: [] },
        sessions: {
          [OLD_SESSION]: {
            messages: [
              { role: 'user', text: 'Una cena veloce con i ceci' },
              { role: 'assistant', text: 'Ecco due idee.', recipeIds: [424242] },
            ],
            recentRecipes: [],
            updatedAt: 1765800000000,
          },
        },
      },
    },
  }),
);
const port = await freePort();
const BASE = `http://127.0.0.1:${port}`;
let server;
let logs = '';

const api = async (method, path, body) => {
  const res = await fetch(BASE + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
};

before(async () => {
  server = spawn(process.execPath, ['src/server.js'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => (logs += chunk));
  server.stderr.on('data', (chunk) => (logs += chunk));

  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${BASE}/api/health`);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`il server non è partito:\n${logs}`);
});
after(() => server?.kill());

const USER = 'api-test-user-0001';
const SESSION = 'api-test-session-0001';

describe('API', () => {
  test('health risponde e non espone le chiavi', async () => {
    const { status, data } = await api('GET', '/api/health');
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.recipesInRag, 0);
    assert.deepEqual(Object.keys(data.keys).sort(), ['anthropic', 'spoonacular']);
    assert.equal(typeof data.keys.anthropic, 'boolean');
  });

  test('chat: id e messaggi non validi vengono rifiutati', async () => {
    const bad = [
      { userId: 'x', sessionId: SESSION, message: 'ciao' },
      { userId: '__proto__', sessionId: SESSION, message: 'ciao' },
      { userId: USER, sessionId: '../../etc', message: 'ciao' },
      { userId: USER, sessionId: SESSION, message: '   ' },
      { userId: USER, sessionId: SESSION, message: 'a'.repeat(2001) },
      { userId: USER, sessionId: SESSION },
    ];
    for (const body of bad) {
      const { status } = await api('POST', '/api/chat', body);
      assert.equal(status, 400, JSON.stringify(body).slice(0, 80));
    }
  });

  test('chat: se il servizio AI non risponde arriva un errore comprensibile', async () => {
    const { status, data } = await api('POST', '/api/chat', { userId: USER, sessionId: SESSION, message: 'ciao' });
    assert.equal(status, 502);
    assert.match(data.error, /servizio AI/);

    // Il messaggio non ha avuto risposta: nessuna chat salvata, nemmeno vuota.
    const saved = await api('GET', `/api/sessions/${USER}`);
    assert.deepEqual(saved.data.sessions, []);
  });

  test('ingest senza chiave Spoonacular: errore 502 con spiegazione', async () => {
    const { status, data } = await api('POST', '/api/rag/ingest', { number: 1 });
    assert.equal(status, 502);
    assert.match(data.error, /SPOONACULAR_API_KEY/);
  });

  test('memoria: lettura, id non valido e cancellazione', async () => {
    let res = await api('GET', `/api/memory/${USER}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.profile.intolerances, []);

    res = await api('GET', '/api/memory/__proto__');
    assert.equal(res.status, 400);

    res = await api('DELETE', `/api/memory/${USER}`);
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
  });

  test('chat salvate: elenco e lettura, anche nel formato precedente', async () => {
    let res = await api('GET', `/api/sessions/${OLD_USER}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.sessions, [
      {
        id: OLD_SESSION,
        title: 'Una cena veloce con i ceci',
        createdAt: 1765800000000,
        updatedAt: 1765800000000,
        messageCount: 2,
      },
    ]);

    res = await api('GET', `/api/sessions/${OLD_USER}/${OLD_SESSION}`);
    assert.equal(res.status, 200);
    assert.equal(res.data.title, 'Una cena veloce con i ceci');
    assert.deepEqual(res.data.messages, [
      { role: 'user', text: 'Una cena veloce con i ceci', at: null, recipes: [] },
      { role: 'assistant', text: 'Ecco due idee.', at: null, recipes: [] },
    ]);
  });

  test('chat salvate: id non validi e chat inesistenti', async () => {
    assert.equal((await api('GET', '/api/sessions/__proto__')).status, 400);
    assert.equal((await api('GET', `/api/sessions/${OLD_USER}/../../etc`)).status, 404);
    assert.equal((await api('GET', `/api/sessions/${OLD_USER}/x`)).status, 400);

    const missing = await api('GET', `/api/sessions/${OLD_USER}/api-nessuna-chat-01`);
    assert.equal(missing.status, 404);
    assert.match(missing.data.error, /non trovata/);
  });

  test('cancellare la memoria cancella anche le chat', async () => {
    assert.equal((await api('DELETE', `/api/memory/${OLD_USER}`)).status, 200);
    assert.deepEqual((await api('GET', `/api/sessions/${OLD_USER}`)).data.sessions, []);
    assert.equal((await api('GET', `/api/sessions/${OLD_USER}/${OLD_SESSION}`)).status, 404);
  });

  test('un endpoint API inesistente dà 404', async () => {
    const { status } = await api('GET', '/api/non-esiste');
    assert.equal(status, 404);
  });
});
