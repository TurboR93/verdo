// Il backend su Cloudflare Pages: le stesse rotte che in locale pubblica Express.

import { routes } from '../../backend/src/api.js';
import { checkPassword } from '../../backend/src/cloudflare/access.js';
import { overDailyLimit } from '../../backend/src/cloudflare/dailyLimit.js';

const MAX_BODY = 50_000;

const table = routes.map(({ method, path, handler }) => ({
  method,
  handler,
  pattern: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`),
}));

const error = (status, message) => Response.json({ error: message }, { status });

export async function onRequest({ request, env }) {
  // Prima di tutto la password: senza, nessun endpoint risponde.
  try {
    const refused = await checkPassword(request, env);
    if (refused) return error(refused.status, refused.error);
  } catch (err) {
    console.error('[accesso]', err);
    return error(500, 'Errore interno del server.');
  }

  const { pathname } = new URL(request.url);
  const route = table.find((r) => r.method === request.method && r.pattern.test(pathname));
  if (!route) return error(404, 'Endpoint inesistente.');

  let body;
  if (request.method === 'POST') {
    const text = await request.text();
    if (text.length > MAX_BODY) return error(413, 'Richiesta troppo grande.');
    try {
      body = JSON.parse(text || '{}');
    } catch {
      return error(400, 'JSON non valido.');
    }
  }

  try {
    if (pathname === '/api/chat') {
      const message = await overDailyLimit(request, env);
      if (message) return error(429, message);
    }
    const { status = 200, data } = await route.handler({
      params: { ...pathname.match(route.pattern).groups },
      body,
      header: (name) => request.headers.get(name),
    });
    return Response.json(data, { status });
  } catch (err) {
    console.error('[api]', err);
    return error(500, 'Errore interno del server.');
  }
}
