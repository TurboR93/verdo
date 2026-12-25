// Chiamate al backend e gestione degli identificativi salvati nel browser.

const USER_KEY = 'verdo.userId';
const SESSION_KEY = 'verdo.sessionId';

const PASSWORD_KEY = 'verdo.password';

const newId = () => crypto.randomUUID();

function readStored(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // navigazione privata: gli id valgono solo per questa scheda
  }
}

function store(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // come sopra
  }
  return value;
}

/** Id stabile dell'utente: è la chiave della memoria a lungo termine. */
export const getUserId = () => readStored(USER_KEY) || store(USER_KEY, newId());

/** Id della chat in corso: resta uguale dopo un ricaricamento della pagina. */
export const getSessionId = () => readStored(SESSION_KEY) || store(SESSION_KEY, newId());

/** Rende `id` la chat in corso (riaprendo una chat precedente). */
export const setSessionId = (id) => store(SESSION_KEY, id);

/** Id per una chat nuova, che diventa quella in corso. */
export const newSessionId = () => store(SESSION_KEY, newId());

// La password della demo online: arriva dal link (https://…/#password) oppure è quella
// già usata su questo browser. La parte dopo # non viene mai inviata al server.
function passwordFromLink() {
  const match = window.location.hash.match(/^#([a-z]{6})$/i);
  if (match) window.history.replaceState(null, '', window.location.pathname);
  return match?.[1];
}

let password = passwordFromLink() ?? readStored(PASSWORD_KEY) ?? '';

export const hasPassword = () => Boolean(password);

/** Chiede al server se si può entrare, con la password indicata o con quella già nota. */
export async function checkAccess(newPassword = password) {
  password = newPassword.trim();
  await request('/api/access');
  if (password) store(PASSWORD_KEY, password);
}

async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(path, {
      ...options,
      headers: {
        ...options.headers,
        ...(password && { 'x-verdo-password': encodeURIComponent(password) }),
      },
    });
  } catch {
    throw new Error('Il server non risponde. È avviato il backend?');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || `Errore ${res.status}`);
    error.status = res.status;
    throw error;
  }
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

export const fetchSessions = (userId) => request(`/api/sessions/${userId}`);

/** La chat salvata, o null se sul server non c'è (chat nuova o memoria azzerata). */
export const fetchChat = (userId, sessionId) =>
  request(`/api/sessions/${userId}/${sessionId}`).catch((err) => {
    if (err.status === 404) return null;
    throw err;
  });
