// Calcola con Workers AI i vettori delle ricette usati online e li salva in
// backend/data/embeddings-cloudflare.json. Da rilanciare dopo ogni ingest, dalla root:
//   npx wrangler@4.86.0 login                  (solo la prima volta)
//   npm install --no-save wrangler@4.86.0
//   npm run embed-cloudflare --prefix backend

import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';
import { embedWith } from '../cloudflare/embedWith.js';
import { embeddingText } from '../rag/ingest.js';

const at = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const BATCH = 50;

const { env, dispose } = await getPlatformProxy({ configPath: at('../../../wrangler.toml') });
try {
  const { recipes } = JSON.parse(await fs.readFile(at('../../data/recipes.json'), 'utf8'));
  const model = env.EMBEDDING_MODEL;
  const embeddings = {};
  for (let i = 0; i < recipes.length; i += BATCH) {
    const batch = recipes.slice(i, i + BATCH);
    const vectors = await embedWith(env.AI, model, batch.map(embeddingText));
    batch.forEach((recipe, j) => (embeddings[recipe.id] = vectors[j]));
  }
  await fs.writeFile(at('../../data/embeddings-cloudflare.json'), JSON.stringify({ model, embeddings }));
  console.log(`${recipes.length} ricette, modello ${model}.`);
} finally {
  await dispose();
}
