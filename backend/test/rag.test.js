// RAG, tool e memoria con ricette di prova: nessuna chiave, nessuna chiamata esterna
// (serve solo il modello di embedding, già in cache dopo il primo avvio).
import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { isolateEnv, seedRag, RECIPES } from './helpers.js';

isolateEnv();
const { executeTool } = await import('../src/rag/tools.js');
const { count } = await import('../src/rag/vectorStore.js');
const mem = await import('../src/memory/store.js');

const U1 = 'test-user-0001';
const U2 = 'test-user-0002';

async function search(userId, input) {
  const ctx = { userId, recipesFound: [] };
  const result = await executeTool('search_recipes', input, ctx);
  assert.equal(result.isError, false, result.content);
  return { ...JSON.parse(result.content), ctx };
}
const ids = (data) => data.recipes.map((r) => r.id);

before(async () => {
  await seedRag();
});

describe('ricerca nella RAG', () => {
  test('le ricette di prova sono nel database', async () => {
    assert.equal(await count(), RECIPES.length);
  });

  test('ricerca semantica: il curry di ceci esce per primo', async () => {
    const r = await search(U1, { query: 'quick creamy chickpea curry with indian flavors for a weeknight dinner' });
    assert.equal(r.recipes[0].id, 1);
  });

  test('le ricette trovate finiscono nel contesto come schede', async () => {
    const r = await search(U1, { query: 'warming soup for winter' });
    assert.deepEqual(r.ctx.recipesFound.map((c) => c.id), ids(r));
    assert.deepEqual(Object.keys(r.ctx.recipesFound[0]).sort(), ['glutenFree', 'id', 'image', 'readyInMinutes', 'servings', 'sourceUrl', 'title']);
  });

  test('number limita i risultati', async () => {
    const r = await search(U1, { query: 'something sweet and chocolatey for dessert', number: 2 });
    assert.equal(r.recipes[0].id, 5);
    assert.equal(r.recipes.length, 2);
  });

  test('exclude_ingredients toglie le ricette con quell\'ingrediente, anche al plurale', async () => {
    const r = await search(U1, { query: 'italian main course', exclude_ingredients: ['mushroom'] });
    assert.ok(!ids(r).includes(2), ids(r).join());
  });

  test('max_ready_time tiene le ricette entro il tempo e quelle senza tempo indicato', async () => {
    const r = await search(U1, { query: 'easy breakfast', max_ready_time: 20, number: 6 });
    assert.ok(r.recipes.every((x) => x.readyInMinutes === null || x.readyInMinutes <= 20), JSON.stringify(r.recipes));
    assert.ok(ids(r).includes(9), 'gli overnight oats (tempo non indicato) non vanno esclusi');
  });

  test('una domanda fuori tema non trova (quasi) niente', async () => {
    const r = await search(U1, { query: 'how to change a car tyre on the motorway' });
    assert.ok(r.recipes.length <= 1, ids(r).join());
  });
});

describe('profilo a lungo termine', () => {
  test('update_user_profile salva e normalizza', async () => {
    const res = await executeTool('update_user_profile', {
      intolerances: ['gluten', 'peanut', 'nonsense'],
      disliked_ingredients: ['Tofu'],
      favorite_cuisines: ['Indian'],
      notes: ['cucina per due'],
    }, { userId: U2, recipesFound: [] });
    const { profile } = JSON.parse(res.content);
    assert.deepEqual(profile.intolerances, ['gluten', 'peanut']);
    assert.deepEqual(profile.dislikedIngredients, ['tofu']);
    assert.deepEqual(profile.favoriteCuisines, ['indian']);
  });

  test('allergie e ingredienti sgraditi filtrano sempre la ricerca', async () => {
    const r = await search(U2, { query: 'noodles with peanut sauce, or a pasta, or a breakfast scramble', number: 6 });
    // 3 arachidi, 6 tofu; 3, 7, 8 e 9 contengono glutine
    assert.ok(!ids(r).some((id) => [3, 6, 7, 8, 9].includes(id)), ids(r).join());
    assert.deepEqual(r.applied_filters.intolerances, ['gluten', 'peanut']);
    assert.deepEqual(r.applied_filters.exclude_ingredients, ['tofu']);
  });

  test('un altro utente non eredita il profilo', async () => {
    const r = await search(U1, { query: 'noodles with peanut sauce' });
    assert.ok(ids(r).includes(3), ids(r).join());
  });

  test('remove toglie una voce dal profilo', async () => {
    const res = await executeTool('update_user_profile', { remove: ['tofu'] }, { userId: U2, recipesFound: [] });
    assert.deepEqual(JSON.parse(res.content).profile.dislikedIngredients, []);
  });

  test('resetUser azzera il profilo', async () => {
    await mem.resetUser(U2);
    assert.deepEqual((await mem.getProfile(U2)).intolerances, []);
  });
});

describe('dettagli ed errori dei tool', () => {
  test('get_recipe_details restituisce la ricetta senza embedding e la mette tra le schede', async () => {
    const ctx = { userId: U1, recipesFound: [] };
    const res = await executeTool('get_recipe_details', { recipe_id: 4 }, ctx);
    const details = JSON.parse(res.content);
    assert.equal(details.title, 'Lentil Soup');
    assert.ok(!('embedding' in details));
    assert.deepEqual(ctx.recipesFound.map((c) => c.id), [4]);
  });

  test('gli errori tornano al modello invece di interrompere la chat', async () => {
    const ctx = { userId: U1, recipesFound: [] };
    assert.equal((await executeTool('get_recipe_details', { recipe_id: 999 }, ctx)).isError, true);
    assert.equal((await executeTool('search_recipes', {}, ctx)).isError, true);
    assert.equal((await executeTool('boh', {}, ctx)).isError, true);
  });
});

describe('memoria a breve termine', () => {
  const S = 'session-00000001';

  test('la cronologia tiene gli ultimi 20 messaggi e parte dall\'utente', async () => {
    for (let i = 1; i <= 25; i++) {
      await mem.saveTurn(U1, S, {
        userText: `domanda ${i}`,
        assistantText: `risposta ${i}`,
        recipes: i === 25 ? [{ id: 1, title: 'Chickpea Coconut Curry' }] : [],
      });
    }
    const history = await mem.getHistory(U1, S);
    assert.equal(history.length, 20);
    assert.equal(history[0].role, 'user');
    assert.equal(history[0].text, 'domanda 16');
  });

  test('le ricette mostrate restano nella sessione', async () => {
    assert.deepEqual(await mem.getRecentRecipes(U1, S), [{ id: 1, title: 'Chickpea Coconut Curry' }]);
  });

  test('lo storico completo resta salvato, con orari, titolo e schede', async () => {
    const chat = await mem.getConversation(U1, S);
    assert.equal(chat.messages.length, 50); // oltre la finestra del modello
    assert.equal(chat.title, 'domanda 1');
    assert.equal(chat.messages[0].text, 'domanda 1');
    assert.ok(chat.messages.every((m) => typeof m.at === 'number'));
    assert.deepEqual(chat.messages.at(-1).recipeIds, [1]);
    assert.deepEqual(chat.messages.at(-3).recipeIds, []);
  });

  test('il titolo è il primo messaggio, accorciato', () => {
    assert.equal(mem.makeTitle('  una cena\n veloce  '), 'una cena veloce');
    const long = mem.makeTitle('a'.repeat(100));
    assert.equal(long.length, 60);
    assert.ok(long.endsWith('…'));
  });

  test('elenco delle chat dalla più recente', async () => {
    const S2 = 'session-00000002';
    await new Promise((resolve) => setTimeout(resolve, 5)); // un orario diverso dalla chat S
    await mem.saveTurn(U1, S2, { userText: 'un dolce', assistantText: 'ecco' });
    const list = await mem.listSessions(U1);
    assert.deepEqual(list.map((s) => s.id), [S2, S]);
    assert.deepEqual(list.map((s) => s.messageCount), [2, 50]);
    assert.equal(list[0].title, 'un dolce');
    assert.deepEqual(await mem.listSessions('nessun-utente-01'), []);
  });

  test('leggere una chat che non esiste non la crea', async () => {
    const ghost = 'session-fantasma1';
    assert.equal(await mem.getConversation(U1, ghost), null);
    assert.deepEqual(await mem.getHistory(U1, ghost), []);
    assert.deepEqual(await mem.getRecentRecipes(U1, ghost), []);
    assert.ok(!(await mem.listSessions(U1)).some((s) => s.id === ghost));
  });

  test('isValidId rifiuta id malevoli', () => {
    assert.equal(mem.isValidId('__proto__'), false);
    assert.equal(mem.isValidId('../../etc'), false);
    assert.equal(mem.isValidId('abcd-1234-efgh'), true);
  });

  test('id con il nome di un metodo ("toString") sono utenti come gli altri', async () => {
    assert.deepEqual((await mem.getProfile('toString')).intolerances, []);
    assert.deepEqual((await mem.updateProfile('toString', { intolerances: ['soy'] })).intolerances, ['soy']);
    assert.deepEqual(await mem.listSessions('constructor'), []);
    assert.equal(await mem.getConversation(U1, 'hasOwnProperty'), null);
  });
});
