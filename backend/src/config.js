import 'dotenv/config';

export const config = {
  port: Number(process.env.PORT) || 3001,
  isProduction: process.env.NODE_ENV === 'production',

  // --- LLM ---
  model: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
  effort: process.env.ANTHROPIC_EFFORT || 'low',
  fallbacks: (process.env.ANTHROPIC_FALLBACKS || 'on') !== 'off',
  // Numero massimo di giri "LLM -> tool -> LLM" per un singolo messaggio dell'utente.
  maxToolIterations: 6,

  // --- RAG ---
  spoonacularKey: process.env.SPOONACULAR_API_KEY || '',
  // Modello di embedding: gira in locale, senza chiavi (si scarica al primo avvio).
  embeddingModel: process.env.EMBEDDING_MODEL || 'Xenova/all-MiniLM-L6-v2',
  // Sotto questa somiglianza (coseno) una ricetta non è considerata pertinente.
  ragMinScore: Number(process.env.RAG_MIN_SCORE) || 0.25,
  // Protegge l'endpoint di ingest quando il server è pubblico.
  adminToken: process.env.ADMIN_TOKEN || '',

  // --- Memoria ---
  // Breve termine: quanti messaggi (utente + assistente) restano nel contesto.
  historyWindow: 20,
};
