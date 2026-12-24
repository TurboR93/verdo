// Embedding con Workers AI. Il modello di rag/embeddings.js gira dentro Node e su
// Cloudflare non può girare: qui se ne usa uno equivalente (384 dimensioni, inglese).

/** Ritorna un vettore normalizzato per ogni testo. */
export async function embedWith(ai, model, texts) {
  const { data } = await ai.run(model, { text: texts, pooling: 'cls' });
  return data.map((vector) => {
    const norm = Math.hypot(...vector);
    return vector.map((x) => Math.round((x / norm) * 1e5) / 1e5);
  });
}
