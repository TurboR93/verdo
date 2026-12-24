// Le schede ricetta: si mostrano solo le ricette che il modello propone davvero.
//
// Al posto dell'API di Claude risponde un finto server locale con risposte
// preparate: si prova il giro completo (tool, riga <schede>, memoria) senza
// consumare crediti. Lo scenario si sceglie dalle prime lettere del messaggio.
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { isolateEnv, seedRag } from './helpers.js';

// ---------- Finto server della Messages API ----------

const requests = []; // come arrivano le richieste (per controllarne la forma)
let lastFound = []; // id restituiti dall'ultima ricerca (per sapere cosa aspettarsi)
let calls = 0;

const message = (content, stopReason) => ({
  id: `msg_test_${++calls}`,
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [{ type: 'thinking', thinking: '', signature: 'test' }, ...content],
  stop_reason: stopReason,
  stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 10 },
});
const say = (text) => message([{ type: 'text', text }], 'end_turn');
const callTool = (name, input) =>
  message([{ type: 'tool_use', id: `toolu_test_${calls + 1}`, name, input }], 'tool_use');

const INTRUDER_ID = 4; // ricetta vera, ma mai vista nella chat dello scenario S5

function respond(body) {
  const last = body.messages.at(-1);
  const toolResult = Array.isArray(last.content) && last.content.find((b) => b.type === 'tool_result');
  const turn = body.messages.findLast(
    (m) => m.role === 'user' && Array.isArray(m.content) && m.content.some((b) => b.type === 'text'),
  );
  const [memory, userText] = turn.content.map((b) => b.text);
  const found = toolResult && !toolResult.is_error ? JSON.parse(toolResult.content) : null;
  if (found?.recipes) lastFound = found.recipes.map((r) => r.id);

  switch (userText.slice(0, 2)) {
    case 'S1': // ne propone 2 tra quelle trovate, in ordine inverso
      if (!found) return callTool('search_recipes', { query: 'creamy chickpea curry or pasta for dinner', number: 4 });
      return say(`Ecco due idee.\n\n<schede>${lastFound[1]}, ${lastFound[0]}</schede>`);
    case 'S2': // dimentica la riga <schede>
      if (!found) return callTool('search_recipes', { query: 'something warming for dinner', number: 4 });
      return say('Ecco qualche idea, scegli tu.');
    case 'S3': // nessuna ricetta adatta: riga vuota
      if (!found) return callTool('search_recipes', { query: 'chocolate dessert', number: 3 });
      return say('Non ho trovato niente di adatto, vuoi allargare i criteri?\n<schede></schede>');
    case 'S4': { // chiede i dettagli della prima ricetta ricordata nella chat
      const id = Number(memory.match(/\[id (\d+)\]/)?.[1]);
      if (!toolResult) return callTool('get_recipe_details', { recipe_id: id });
      return say(`Ecco come si prepara.\n- passo 1\n<schede>${id}</schede>`);
    }
    case 'S5': // un id inventato e uno vero ma mai visto in questa chat
      return say(`Prova questa.\n<schede>999999, ${INTRUDER_ID}</schede>`);
    case 'S6': // nello stesso momento cerca e salva un'allergia, con la ricerca per prima
      if (!found) {
        return message(
          [
            { type: 'tool_use', id: 'toolu_s6_search', name: 'search_recipes', input: { query: 'cold noodles with peanut sauce', number: 6 } },
            { type: 'tool_use', id: 'toolu_s6_profile', name: 'update_user_profile', input: { intolerances: ['peanut'] } },
          ],
          'tool_use',
        );
      }
      return say('Ecco.');
    default:
      return say('Scenario sconosciuto.');
  }
}

const fakeApi = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    const body = JSON.parse(raw || '{}');
    requests.push({ path: req.url, beta: req.headers['anthropic-beta'] ?? '', body });
    res.writeHead(200, { 'content-type': 'application/json', 'request-id': `req_test_${calls}` });
    res.end(JSON.stringify(respond(body)));
  });
});
await new Promise((resolve) => fakeApi.listen(0, '127.0.0.1', resolve));

// Il backend parla con il finto server; il client Claude legge l'indirizzo alla creazione.
isolateEnv({ ANTHROPIC_BASE_URL: `http://127.0.0.1:${fakeApi.address().port}` });
const { runChatTurn, extractCardIds, loadChat } = await import('../src/llm/agent.js');
const { config } = await import('../src/config.js');

const USER = 'cards-user-0001';
const chat = (sessionId, userText, userId = USER) => runChatTurn({ userId, sessionId, userText });
const cardIds = (result) => result.recipes.map((r) => r.id);

before(async () => {
  await seedRag();
});
after(() => fakeApi.close());

describe('lettura della riga <schede>', () => {
  test('toglie la riga dal testo e legge gli id in ordine', () => {
    assert.deepEqual(extractCardIds('Ecco due idee.\n\n<schede>12, 7</schede>'), { text: 'Ecco due idee.', ids: [12, 7] });
  });

  test('riga vuota: nessuna scheda', () => {
    assert.deepEqual(extractCardIds('Niente di adatto.\n<schede></schede>'), { text: 'Niente di adatto.', ids: [] });
  });

  test('riga assente: ids null', () => {
    assert.deepEqual(extractCardIds('Solo testo.'), { text: 'Solo testo.', ids: null });
  });

  test('riga non chiusa o con spazi e a capo', () => {
    assert.deepEqual(extractCardIds('Ciao <schede> 3 ,\n 5 ').ids, [3, 5]);
    assert.equal(extractCardIds('Ciao <schede> 3 ,\n 5 ').text, 'Ciao');
  });
});

describe('schede in una chat completa (finto server Claude)', () => {
  let shownInS1;

  test('S1: solo le ricette proposte, nell\'ordine del testo', async () => {
    const result = await chat('cards-session-0001', 'S1 qualcosa con i ceci');
    assert.ok(lastFound.length >= 2, `la ricerca deve trovare almeno 2 ricette (${lastFound})`);
    assert.deepEqual(cardIds(result), [lastFound[1], lastFound[0]]);
    assert.doesNotMatch(result.reply, /schede/i);
    assert.ok(result.recipes.every((r) => r.title && r.image && r.sourceUrl));
    shownInS1 = cardIds(result);
  });

  test('S4: la chat ricorda solo le ricette mostrate e ne descrive una', async () => {
    const result = await chat('cards-session-0001', 'S4 dimmi come si prepara');
    assert.deepEqual(cardIds(result), [shownInS1[0]]);
  });

  test('la chat riaperta ha gli stessi messaggi e le stesse schede', async () => {
    const saved = await loadChat(USER, 'cards-session-0001');
    assert.equal(saved.title, 'S1 qualcosa con i ceci');
    assert.deepEqual(saved.messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
    assert.deepEqual(saved.messages[1].recipes.map((r) => r.id), shownInS1);
    assert.deepEqual(saved.messages[3].recipes.map((r) => r.id), [shownInS1[0]]);
    assert.deepEqual(saved.messages[0].recipes, []);
    assert.doesNotMatch(saved.messages[1].text, /schede/i);
    assert.ok(saved.messages[1].recipes.every((r) => r.title && r.image && r.sourceUrl));
  });

  test('S2: senza la riga si ripiega su tutte le ricette trovate', async () => {
    const result = await chat('cards-session-0002', 'S2 qualcosa di caldo');
    assert.ok(lastFound.length > 0);
    assert.deepEqual(cardIds(result), lastFound);
  });

  test('S3: riga vuota dopo la ricerca, nessuna scheda', async () => {
    const result = await chat('cards-session-0003', 'S3 un dolce al cioccolato');
    assert.deepEqual(result.recipes, []);
    assert.doesNotMatch(result.reply, /schede/i);
  });

  test('S5: id inventati o mai visti nella chat vengono scartati', async () => {
    const result = await chat('cards-session-0005', 'S5 sorprendimi', 'cards-user-0002');
    assert.deepEqual(result.recipes, []);
    assert.equal(result.reply, 'Prova questa.');
  });

  test('S6: un\'allergia appena dichiarata vale già per la ricerca dello stesso turno', async () => {
    const result = await chat('cards-session-0006', 'S6 noodles, sono allergico alle arachidi', 'cards-user-0003');
    assert.deepEqual(result.profile.intolerances, ['peanut']);
    assert.ok(result.recipes.length > 0);
    assert.ok(!cardIds(result).includes(3), 'la ricetta con le arachidi non deve comparire');
  });

  test('le richieste hanno la forma di quelle vere', () => {
    assert.ok(requests.length > 0);
    for (const { path, beta, body } of requests) {
      assert.match(path, /^\/v1\/messages/);
      assert.equal(body.model, config.model);
      assert.equal(body.output_config?.effort, config.effort);
      if (config.fallbacks) {
        assert.match(beta, /server-side-fallback-2026-07-01/);
        assert.equal(body.fallbacks, 'default');
      }
      // Il blocco <memoria> precede sempre il messaggio dell'utente.
      const turn = body.messages.findLast((m) => m.role === 'user' && Array.isArray(m.content) && m.content[0]?.type === 'text');
      assert.match(turn.content[0].text, /^<memoria>/);
    }
  });
});
