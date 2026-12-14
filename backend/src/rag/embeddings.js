// Embedding: trasforma un testo in un vettore numerico che ne rappresenta il significato.
// Testi dal significato simile hanno vettori vicini, ed è su questo che si basa la ricerca.
//
// Il modello (all-MiniLM-L6-v2, 384 dimensioni) gira in locale dentro Node:
// nessuna chiave API e nessun costo. Lavora in inglese, come le ricette di Spoonacular.

import { pipeline } from '@huggingface/transformers';
import { config } from '../config.js';

let extractorPromise;

function getExtractor() {
  extractorPromise ??= pipeline('feature-extraction', config.embeddingModel, { dtype: 'q8' });
  // Se il caricamento fallisce (es. rete assente al primo avvio) si potrà riprovare.
  extractorPromise.catch(() => (extractorPromise = undefined));
  return extractorPromise;
}

/**
 * Carica il modello in anticipo, così la prima ricerca non resta in attesa.
 * Il primo download (circa 25 MB dal CDN di Hugging Face) a volte si interrompe:
 * in quel caso si riprova, con un'attesa che cresce a ogni tentativo.
 */
export async function warmUp({ attempts = 3, delayMs = 2000 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await getExtractor();
    } catch (err) {
      if (attempt >= attempts) throw err;
      console.warn(
        `[embedding] download non riuscito (${err.message}): nuovo tentativo ${attempt + 1}/${attempts}`,
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
}

/** Ritorna un vettore normalizzato per ogni testo. */
export async function embed(texts) {
  const extractor = await getExtractor();
  const output = await extractor(texts, { pooling: 'mean', normalize: true });
  // Cinque decimali bastano e dimezzano il peso del file della RAG.
  return output.tolist().map((vector) => vector.map((x) => Math.round(x * 1e5) / 1e5));
}

export const embedOne = async (text) => (await embed([text]))[0];
