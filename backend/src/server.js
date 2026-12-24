import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { routes } from './api.js';
import { config } from './config.js';
import { count } from './rag/vectorStore.js';
import { warmUp } from './rag/embeddings.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '50kb' }));

for (const { method, path: route, handler } of routes) {
  app[method.toLowerCase()](route, async (req, res) => {
    const { status = 200, data } = await handler({
      params: req.params,
      body: req.body,
      header: (name) => req.get(name),
    });
    res.status(status).json(data);
  });
}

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
