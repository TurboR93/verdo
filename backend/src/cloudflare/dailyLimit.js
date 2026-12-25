// Il link è pubblico e ogni messaggio si paga: qui si mette un tetto giornaliero ai
// messaggi, per visitatore e in totale (i valori sono in wrangler.toml).

export const today = () => new Date().toISOString().slice(0, 10);

export const countUse = (db, day, who) =>
  db
    .prepare(
      'INSERT INTO usage (day, who, messages) VALUES (?, ?, 1) ' +
        'ON CONFLICT (day, who) DO UPDATE SET messages = messages + 1 RETURNING messages',
    )
    .bind(day, who)
    .first('messages');

// L'indirizzo IP non viene salvato: solo un'impronta che cambia ogni giorno.
export async function fingerprint(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

/**
 * Chi è il visitatore. Con IPv6 una sola connessione ha miliardi di indirizzi: contano
 * solo i primi quattro gruppi (/64), altrimenti basterebbe cambiarlo a ogni messaggio.
 */
export function visitorNetwork(ip) {
  if (!ip?.includes(':')) return ip ?? 'sconosciuto';
  const [head, tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? [] : Array(Math.max(0, 8 - left.length - right.length)).fill('0');
  return [...left, ...zeros, ...right].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}

export const visitorId = (request, day) =>
  fingerprint(`${day} ${visitorNetwork(request.headers.get('cf-connecting-ip'))}`);

/** Conta un messaggio. Ritorna il testo da mostrare se il tetto è superato, altrimenti null. */
export async function overDailyLimit(request, env) {
  const day = today();
  const visitor = await visitorId(request, day);

  if ((await countUse(env.DB, day, visitor)) > Number(env.MAX_MESSAGES_PER_VISITOR)) {
    return 'Per oggi hai raggiunto il numero massimo di messaggi: torna domani!';
  }
  const total = await countUse(env.DB, day, 'totale');
  // Al primo messaggio del giorno si buttano i conteggi vecchi.
  if (total === 1) await env.DB.prepare('DELETE FROM usage WHERE day < ?').bind(day).run();
  return total > Number(env.MAX_MESSAGES_PER_DAY)
    ? 'Per oggi la demo ha raggiunto il numero massimo di messaggi: torna domani!'
    : null;
}
