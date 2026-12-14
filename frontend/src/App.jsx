import { useEffect, useRef, useState } from 'react';
import { fetchProfile, forgetUser, getUserId, newSessionId, sendMessage } from './api.js';
import RecipeCard from './components/RecipeCard.jsx';
import MemoryPanel from './components/MemoryPanel.jsx';

const WELCOME = {
  role: 'assistant',
  text:
    'Ciao, sono Verdò! Ti aiuto a trovare ricette vegetali su misura per te. ' +
    'Dimmi di cosa hai voglia, cosa hai in dispensa o quanto tempo hai.',
};

const SUGGESTIONS = [
  'Una cena veloce con i ceci',
  'Un dolce vegano senza glutine',
  'Cosa cucino stasera?',
];

const emptyProfile = {
  diet: null,
  intolerances: [],
  dislikedIngredients: [],
  likedIngredients: [],
  favoriteCuisines: [],
  notes: [],
};

export default function App() {
  const [userId] = useState(getUserId);
  const [sessionId, setSessionId] = useState(newSessionId);
  const [messages, setMessages] = useState([WELCOME]);
  const [profile, setProfile] = useState(emptyProfile);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  // Su mobile il pannello della memoria è chiuso e si apre dal bottone "Memoria".
  const [memoryOpen, setMemoryOpen] = useState(false);
  const bottomRef = useRef(null);

  useEffect(() => {
    fetchProfile(userId)
      .then((data) => setProfile(data.profile))
      .catch(() => {});
  }, [userId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  async function send(text) {
    const message = text.trim();
    if (!message || loading) return;

    setInput('');
    setLoading(true);
    setMessages((prev) => [...prev, { role: 'user', text: message }]);

    try {
      const data = await sendMessage(userId, sessionId, message);
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: data.reply, recipes: data.recipes },
      ]);
      setProfile(data.profile);
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'error', text: err.message }]);
    } finally {
      setLoading(false);
    }
  }

  function startNewChat() {
    setSessionId(newSessionId());
    setMessages([WELCOME]);
  }

  async function forget() {
    if (!window.confirm('Vuoi cancellare tutto ciò che Verdò ricorda di te?')) return;
    try {
      await forgetUser(userId);
      setProfile(emptyProfile);
      setMemoryOpen(false);
      startNewChat();
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'error', text: err.message }]);
    }
  }

  function onKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send(input);
    }
  }

  return (
    <div className="layout">
      <aside className={`sidebar${memoryOpen ? ' memory-open' : ''}`}>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">🌿</span>
          <div>
            <h1>Verdò</h1>
            <p>Ricette plant-based su misura</p>
          </div>
        </div>

        <div className="sidebar-actions">
          <button
            className="btn memory-toggle"
            onClick={() => setMemoryOpen((open) => !open)}
            aria-expanded={memoryOpen}
            aria-controls="memory-panel"
          >
            Memoria
          </button>
          <button className="btn" onClick={startNewChat}>
            Nuova chat
          </button>
        </div>

        <MemoryPanel profile={profile} onForget={forget} />
      </aside>

      <main className="chat">
        <div className="messages" aria-live="polite">
          {messages.map((message, index) => (
            <div key={index} className={`row ${message.role}`}>
              <div className="bubble">{message.text}</div>
              {message.recipes?.length > 0 && (
                <div className="recipes">
                  {message.recipes.map((recipe) => (
                    <RecipeCard key={recipe.id} recipe={recipe} />
                  ))}
                </div>
              )}
            </div>
          ))}

          {messages.length === 1 && (
            <div className="suggestions">
              {SUGGESTIONS.map((text) => (
                <button key={text} className="chip" onClick={() => send(text)}>
                  {text}
                </button>
              ))}
            </div>
          )}

          {loading && (
            <div className="row assistant">
              <div className="bubble typing" aria-label="Verdò sta scrivendo">
                <span />
                <span />
                <span />
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
            send(input);
          }}
        >
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Scrivi qui: ingredienti, voglie, tempo a disposizione…"
            rows={1}
            maxLength={2000}
            aria-label="Messaggio"
          />
          <button className="btn primary" type="submit" disabled={loading || !input.trim()}>
            Invia
          </button>
        </form>
      </main>
    </div>
  );
}
