// Memoria su file JSON (backend/data/memory.json): semplice da ispezionare in locale.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = process.env.MEMORY_FILE || path.resolve(here, '../../data/memory.json');

let state = null; // { users: { [userId]: { profile, sessions } } }
let writeQueue = Promise.resolve();

async function load() {
  if (state) return state;
  try {
    state = JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
  } catch {
    state = { users: {} };
  }
  state.users ??= {};
  return state;
}

function persist() {
  // Le scritture sono messe in coda, così due richieste simultanee non si sovrascrivono.
  writeQueue = writeQueue
    .then(async () => {
      await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
      const tmp = DATA_FILE + '.tmp';
      await fs.writeFile(tmp, JSON.stringify(state, null, 2), 'utf8');
      await fs.rename(tmp, DATA_FILE);
    })
    .catch((err) => console.error('[memoria] salvataggio fallito:', err.message));
  return writeQueue;
}

export async function readUser(userId) {
  const { users } = await load();
  // hasOwn: un id come "toString" non deve restituire un metodo di Object.prototype.
  return Object.hasOwn(users, userId) ? users[userId] : null;
}

export async function writeUser(userId, user) {
  (await load()).users[userId] = user;
  await persist();
}

export async function removeUser(userId) {
  delete (await load()).users[userId];
  await persist();
}
