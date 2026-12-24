// Ricette della RAG su file JSON (backend/data/recipes.json).

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const RAG_FILE = process.env.RAG_FILE || path.resolve(here, '../../data/recipes.json');

/** { model, recipes } oppure null se il file non c'è ancora. */
export async function readRecipes() {
  try {
    return JSON.parse(await fs.readFile(RAG_FILE, 'utf8'));
  } catch {
    return null;
  }
}

export async function writeRecipes(store) {
  await fs.mkdir(path.dirname(RAG_FILE), { recursive: true });
  const tmp = RAG_FILE + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(store), 'utf8');
  await fs.rename(tmp, RAG_FILE);
}
