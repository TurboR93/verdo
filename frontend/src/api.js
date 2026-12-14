// Chiamate al backend e gestione degli identificativi salvati nel browser.

const USER_KEY = 'verdo.userId';

const newId = () => crypto.randomUUID();

/** Id stabile dell'utente: è la chiave della memoria a lungo termine. */
export function getUserId() {
  let id = null;
  try {
    id = localStorage.getItem(USER_KEY);
    if (!id) {
      id = newId();
      localStorage.setItem(USER_KEY, id);
    }
  } catch {
    id = id || newId(); // navigazione privata: l'id vale solo per questa scheda
  }
  return id;
}

/** Id della conversazione: uno nuovo a ogni "Nuova chat". */
export const newSessionId = newId;

async function request(path, options) {
  let res;
  try {
    res = await fetch(path, options);
  } catch {
    throw new Error('Il server non risponde. È avviato il backend?');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Errore ${res.status}`);
  return data;
}

export const sendMessage = (userId, sessionId, message) =>
  request('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, sessionId, message }),
  });

export const fetchProfile = (userId) => request(`/api/memory/${userId}`);

export const forgetUser = (userId) => request(`/api/memory/${userId}`, { method: 'DELETE' });
