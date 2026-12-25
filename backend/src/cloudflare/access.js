// La password della demo online (segreto ACCESS_PASSWORD su Cloudflare). La controlla il
// server a ogni chiamata: nascondere la pagina non basterebbe, le API resterebbero aperte.

import { countUse, fingerprint, today, visitorId } from './dailyLimit.js';

const MAX_WRONG_PER_DAY = 10;

const normalize = (text) => text.trim().toLowerCase();

/** Ritorna null se si può entrare, altrimenti { status, error }. */
export async function checkPassword(request, env) {
  if (!env.ACCESS_PASSWORD) return null;

  const given = request.headers.get('x-verdo-password');
  if (!given) return { status: 401, error: 'Serve la password della demo.' };

  // Il blocco si controlla prima della password, altrimenti chi va a tentativi
  // saprebbe comunque quando ha trovato quella giusta.
  const day = today();
  const who = `password-${await visitorId(request, day)}`;
  const wrong = await env.DB.prepare('SELECT messages FROM usage WHERE day = ? AND who = ?')
    .bind(day, who)
    .first('messages');
  if (wrong >= MAX_WRONG_PER_DAY) {
    return { status: 429, error: 'Troppi tentativi sbagliati: riprova domani.' };
  }

  // Si confrontano le impronte: hanno sempre la stessa lunghezza e non dicono quante
  // lettere erano giuste.
  const [a, b] = await Promise.all([given, env.ACCESS_PASSWORD].map((p) => fingerprint(normalize(p))));
  if (a === b) return null;

  await countUse(env.DB, day, who);
  return { status: 401, error: 'Password errata.' };
}
