// Memoria online: una riga per utente nel database D1 (vedi migrations/).
// Stesse funzioni di storage/memoryFile.js, ma i dati restano anche dopo un riavvio.

import { env } from 'cloudflare:workers';

export async function readUser(userId) {
  const data = await env.DB.prepare('SELECT data FROM users WHERE id = ?').bind(userId).first('data');
  return data ? JSON.parse(data) : null;
}

export async function writeUser(userId, user) {
  await env.DB.prepare(
    'INSERT INTO users (id, data, updated_at) VALUES (?1, ?2, ?3) ' +
      'ON CONFLICT (id) DO UPDATE SET data = ?2, updated_at = ?3',
  )
    .bind(userId, JSON.stringify(user), Date.now())
    .run();
}

export async function removeUser(userId) {
  await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId).run();
}
