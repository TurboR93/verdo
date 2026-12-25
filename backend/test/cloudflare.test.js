// Le parti usate solo online: tetto giornaliero ai messaggi e vettori delle ricette.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkPassword } from '../src/cloudflare/access.js';
import { overDailyLimit, visitorNetwork } from '../src/cloudflare/dailyLimit.js';
import { embedWith } from '../src/cloudflare/embedWith.js';

const json = (file) => JSON.parse(fs.readFileSync(new URL(`../data/${file}`, import.meta.url), 'utf8'));

/** Un finto database D1 con la sola tabella dei conteggi. */
function fakeDb() {
  const rows = new Map();
  const statement = (sql, args = []) => ({
    bind: (...values) => statement(sql, values),
    first: async () => {
      const key = args.join(' ');
      if (sql.startsWith('SELECT')) return rows.get(key) ?? null;
      rows.set(key, (rows.get(key) ?? 0) + 1);
      return rows.get(key);
    },
    run: async () => {
      for (const key of rows.keys()) if (key < args[0]) rows.delete(key);
    },
  });
  return { rows, prepare: (sql) => statement(sql) };
}

const from = (ip) => new Request('https://verdo.test/api/chat', { headers: { 'cf-connecting-ip': ip } });

describe('tetto giornaliero ai messaggi', () => {
  test('ferma il singolo visitatore, non gli altri', async () => {
    const env = { DB: fakeDb(), MAX_MESSAGES_PER_VISITOR: '2', MAX_MESSAGES_PER_DAY: '10' };
    assert.equal(await overDailyLimit(from('1.1.1.1'), env), null);
    assert.equal(await overDailyLimit(from('1.1.1.1'), env), null);
    assert.match(await overDailyLimit(from('1.1.1.1'), env), /hai raggiunto/);
    assert.equal(await overDailyLimit(from('2.2.2.2'), env), null);
  });

  test('con IPv6 cambiare indirizzo nella stessa rete non azzera il conteggio', async () => {
    assert.equal(visitorNetwork('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), '2001:db8:1:2');
    assert.equal(visitorNetwork('2001:0DB8:1:2::1'), '2001:db8:1:2');
    assert.equal(visitorNetwork('2001:db8::1'), '2001:db8:0:0');
    assert.equal(visitorNetwork('93.38.1.2'), '93.38.1.2');
    const env = { DB: fakeDb(), MAX_MESSAGES_PER_VISITOR: '1', MAX_MESSAGES_PER_DAY: '10' };
    assert.equal(await overDailyLimit(from('2001:db8:1:2::1'), env), null);
    assert.match(await overDailyLimit(from('2001:db8:1:2:9:9:9:9'), env), /hai raggiunto/);
    assert.equal(await overDailyLimit(from('2001:db8:1:3::1'), env), null);
  });

  test('ferma tutti quando si supera il totale', async () => {
    const env = { DB: fakeDb(), MAX_MESSAGES_PER_VISITOR: '5', MAX_MESSAGES_PER_DAY: '2' };
    assert.equal(await overDailyLimit(from('1.1.1.1'), env), null);
    assert.equal(await overDailyLimit(from('2.2.2.2'), env), null);
    assert.match(await overDailyLimit(from('3.3.3.3'), env), /la demo ha raggiunto/);
  });

  test('non salva l\'indirizzo IP e butta i conteggi dei giorni passati', async () => {
    const env = { DB: fakeDb(), MAX_MESSAGES_PER_VISITOR: '5', MAX_MESSAGES_PER_DAY: '5' };
    env.DB.rows.set('2020-01-01 totale', 9);
    await overDailyLimit(from('1.1.1.1'), env);
    const keys = [...env.DB.rows.keys()];
    assert.equal(keys.length, 2);
    assert.ok(keys.every((key) => !key.includes('1.1.1.1') && !key.startsWith('2020')));
  });
});

describe('password della demo', () => {
  const ask = (env, password, ip = '1.1.1.1') =>
    checkPassword(
      new Request('https://verdo.test/api/access', {
        headers: { 'cf-connecting-ip': ip, ...(password && { 'x-verdo-password': password }) },
      }),
      env,
    );

  test('entra solo chi ha la password giusta, anche scritta in maiuscolo', async () => {
    const env = { DB: fakeDb(), ACCESS_PASSWORD: 'abcdef' };
    assert.equal((await ask(env)).status, 401);
    assert.equal((await ask(env, 'abcdeg')).status, 401);
    assert.equal(await ask(env, 'abcdef'), null);
    assert.equal(await ask(env, 'ABCDEF'), null);
  });

  test('dopo 10 errori non entra più nemmeno con quella giusta, gli altri sì', async () => {
    const env = { DB: fakeDb(), ACCESS_PASSWORD: 'abcdef' };
    for (let i = 0; i < 10; i++) assert.equal((await ask(env, 'zzzzzz')).status, 401);
    assert.equal((await ask(env, 'abcdef')).status, 429);
    assert.equal(await ask(env, 'abcdef', '2.2.2.2'), null);
  });

  test('chi non scrive niente non consuma tentativi; senza segreto l\'accesso è libero', async () => {
    const env = { DB: fakeDb(), ACCESS_PASSWORD: 'abcdef' };
    for (let i = 0; i < 12; i++) await ask(env);
    assert.equal(await ask(env, 'abcdef'), null);
    assert.equal(await ask({ DB: fakeDb() }), null);
  });
});

describe('vettori delle ricette per la ricerca online', () => {
  test('ogni ricetta ha il suo vettore (altrimenti: npm run embed-cloudflare)', () => {
    const { recipes } = json('recipes.json');
    const { embeddings } = json('embeddings-cloudflare.json');
    assert.deepEqual(
      recipes.map((r) => String(r.id)).sort(),
      Object.keys(embeddings).sort(),
    );
    assert.ok(Object.values(embeddings).every((v) => v.length === 384));
  });

  test('i vettori di Workers AI vengono normalizzati', async () => {
    const ai = { run: async () => ({ data: [[3, 4]] }) };
    assert.deepEqual(await embedWith(ai, 'modello', ['testo']), [[0.6, 0.8]]);
  });
});
