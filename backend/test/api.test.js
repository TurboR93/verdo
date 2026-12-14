// Gli endpoint HTTP del server vero, avviato su una porta libera con dati temporanei.
// L'API di Claude punta a una porta chiusa e la chiave Spoonacular è vuota: si
// controllano validazioni ed errori senza chiamare nessun servizio esterno.
import { spawn } from 'node:child_process';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { freePort, isolateEnv } from './helpers.js';

isolateEnv();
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

  test('un endpoint API inesistente dà 404', async () => {
    const { status } = await api('GET', '/api/non-esiste');
    assert.equal(status, 404);
  });
});
