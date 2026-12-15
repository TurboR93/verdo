// Le correzioni ai dati di Spoonacular e il filtro sulle parole: funzioni pure,
// nessun modello e nessuna rete.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { isolateEnv } from './helpers.js';

isolateEnv();
const { bannedWordsRegExp } = await import('../src/rag/tools.js');
const { animalIngredients } = await import('../src/rag/ingest.js');
const { toDocument, dropTimeSentences } = await import('../src/rag/spoonacular.js');

describe('parole da evitare (allergie e ingredienti esclusi)', () => {
  const cases = [
    // [parola, testo, deve trovarla]
    ['egg', '2 eggs, beaten', true],
    ['egg', '1 egg', true],
    ['egg', '1 large eggplant', false],
    ['wheat', 'whole wheat flour', true],
    ['wheat', 'buckwheat noodles', false],
    ['berry', 'mixed berries', true],
    ['berry', '1 cup berry compote', true],
    ['peanut', 'peanut butter', true],
    ['peanut', 'roasted peanuts', true],
    ['tomato', '3 tomatoes', true],
    ['soy', 'soy sauce', true],
    ['soy', 'soybean oil', false],
    ['soybean', 'soybean oil', true],
    ['almond', 'Almond Milk', true],
    ['pine nut', 'toasted pine nuts', true],
    ['pine nut', 'pineapple chunks', false],
    ['tofu', 'tofurkey', false],
    ['mushroom', '300 g mushrooms', true],
    ['a.b', 'axb', false], // i caratteri speciali valgono alla lettera
    // Sinonimi: stesso ingrediente con il nome americano o britannico
    ['coriander', 'Fresh cilantro, optional', true],
    ['cilantro', '1 tsp ground coriander', true],
    ['Coriander', 'chopped cilantro', true],
    ['eggplant', '2 aubergines', true],
    ['chickpea', '1 can garbanzo beans', true],
    ['scallion', '3 green onions, sliced', true],
    ['coriander', '1 tsp cumin', false],
  ];
  for (const [word, text, expected] of cases) {
    test(`"${word}" ${expected ? 'trova' : 'non trova'} "${text}"`, () => {
      assert.equal(bannedWordsRegExp([word]).test(text), expected);
    });
  }

  test('nessuna parola: nessun filtro', () => {
    assert.equal(bannedWordsRegExp([]), null);
  });

  test('parole con parentesi o simboli non rompono l\'espressione', () => {
    assert.doesNotThrow(() => bannedWordsRegExp(['c++', '(tofu', '[x]']));
  });
});

describe('ricette non vegane scartate all\'ingest', () => {
  const recipe = (...ingredients) => ({ ingredients });
  const cases = [
    [['2 cups Kettle & Fire Beef Bone Broth'], 1],
    [['1 lb chicken breast'], 1],
    [['4 slices bacon', '1 onion'], 1],
    [['2 anchovies, minced'], 1],
    [['1 packet gelatin'], 1],
    [['1 cup vegetable or chicken broth'], 0],
    [['2 vegan sausages'], 0],
    [['1 tsp chicken-style seasoning'], 0],
    [['200 g soy chorizo'], 0],
    [['200 g oyster mushrooms'], 0],
    [["1 bunch lamb's lettuce", '2 tbsp hummus'], 0],
    [['1 can chickpeas', '1 can coconut milk'], 0],
  ];
  for (const [ingredients, expected] of cases) {
    test(`${ingredients.join(' + ')} → ${expected ? 'scartata' : 'tenuta'}`, () => {
      assert.equal(animalIngredients(recipe(...ingredients)).length, expected);
    });
  }
});

describe('tempi di preparazione di Spoonacular', () => {
  const spoonacular = (fields) => ({
    id: 1,
    title: 'Test',
    summary: 'A <b>tasty</b> dish. It takes about 45 minutes from beginning to end. Serves 2.',
    ...fields,
  });

  test('45 minuti senza preparazione né cottura è un segnaposto: tempo non indicato', () => {
    const doc = toDocument(spoonacular({ readyInMinutes: 45, preparationMinutes: null, cookingMinutes: null }));
    assert.equal(doc.readyInMinutes, null);
    assert.equal(doc.summary, 'A tasty dish. Serves 2.');
  });

  test('45 minuti con la preparazione indicata è un tempo vero', () => {
    const doc = toDocument(spoonacular({ readyInMinutes: 45, preparationMinutes: 15, cookingMinutes: 30 }));
    assert.equal(doc.readyInMinutes, 45);
    assert.match(doc.summary, /45 minutes/);
  });

  test('gli altri tempi restano com\'erano', () => {
    assert.equal(toDocument(spoonacular({ readyInMinutes: 30 })).readyInMinutes, 30);
  });

  test('dropTimeSentences toglie solo le frasi con i minuti', () => {
    assert.equal(dropTimeSentences('Easy. Ready in 20 minutes! Great for lunch.'), 'Easy. Great for lunch.');
  });
});
