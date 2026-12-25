import { useEffect, useState } from 'react';
import { checkAccess, hasPassword } from '../api.js';

/** L'ingresso della demo: mostra l'app solo dopo che il server ha accettato la password. */
export default function Gate({ children }) {
  const [state, setState] = useState('checking'); // checking | locked | open
  const [value, setValue] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    checkAccess()
      .then(() => setState('open'))
      .catch((err) => {
        // Se il problema non è la password, lo spiega la chat con i suoi messaggi d'errore.
        if (err.status !== 401 && err.status !== 429) return setState('open');
        if (hasPassword()) setError(err.message);
        setState('locked');
      });
    // Un link con la password aperto nella stessa scheda cambia solo la parte dopo #.
    const reload = () => window.location.reload();
    window.addEventListener('hashchange', reload);
    return () => window.removeEventListener('hashchange', reload);
  }, []);

  async function enter(event) {
    event.preventDefault();
    if (!value.trim()) return;
    setError('');
    try {
      await checkAccess(value);
      setState('open');
    } catch (err) {
      setError(err.message);
    }
  }

  if (state === 'open') return children;
  if (state === 'checking') return null;

  return (
    <div className="gate">
      <form onSubmit={enter}>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">🌿</span>
          <div>
            <h1>Verdò</h1>
            <p>Ricette plant-based su misura</p>
          </div>
        </div>
        <label>
          Questa demo è riservata: scrivi la password che hai ricevuto.
          <input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
          />
        </label>
        {error && <p className="gate-error" role="alert">{error}</p>}
        <button className="btn primary">Entra</button>
      </form>
    </div>
  );
}
