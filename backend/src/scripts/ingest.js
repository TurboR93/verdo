// Popola la RAG da riga di comando.
//
//   npm run ingest                    -> serie predefinita di ricerche (circa 100 ricette)
//   npm run ingest -- "lentil" 30     -> 30 ricette per la ricerca "lentil"

import { ingestRecipes } from '../rag/ingest.js';

const DEFAULT_QUERIES = ['', 'pasta', 'soup', 'salad', 'curry', 'dessert', 'breakfast', 'burger'];
const DEFAULT_NUMBER = 15;

const [query, number] = process.argv.slice(2);
const jobs = query !== undefined
  ? [{ query, number: Number(number) || 20 }]
  : DEFAULT_QUERIES.map((q) => ({ query: q, number: DEFAULT_NUMBER }));

try {
  for (const job of jobs) {
    const label = job.query ? `"${job.query}"` : 'le più popolari';
    process.stdout.write(`Ingest ${label} (${job.number})… `);
    const result = await ingestRecipes(job);
    console.log(
      `aggiunte ${result.added}, già presenti ${result.skipped}, ` +
        `scartate ${result.rejected.length}, totale ${result.total}`,
    );
    for (const { title, found } of result.rejected) {
      console.log(`  scartata perché non vegana: ${title} (${found.join('; ')})`);
    }
  }
  console.log('Fatto: la RAG è in backend/data/recipes.json');
} catch (err) {
  console.error('\nIngest interrotto:', err.message);
  process.exit(1);
}
