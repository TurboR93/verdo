// Scarica il modello di embedding nella cache locale (dentro node_modules), così il
// server non deve scaricarlo all'avvio.
//
//   npm run prepare-model
//
// Su Render gira durante la build: se il download fallisce anche dopo i tentativi,
// fallisce la build, invece di lasciare online un server con la ricerca rotta.

import { config } from '../config.js';
import { embedOne, warmUp } from '../rag/embeddings.js';

try {
  await warmUp({ attempts: 5 });
  const vector = await embedOne('creamy chickpea curry');
  console.log(`Modello di embedding ${config.embeddingModel} pronto (${vector.length} dimensioni).`);
} catch (err) {
  console.error(`Download del modello ${config.embeddingModel} non riuscito: ${err.message}`);
  process.exit(1);
}
