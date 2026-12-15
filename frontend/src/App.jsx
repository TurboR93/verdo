import { useEffect, useRef, useState } from 'react';
import {
  fetchChat,
  fetchProfile,
  fetchSessions,
  forgetUser,
  getSessionId,
  getUserId,
  newSessionId,
  sendMessage,
  setSessionId as rememberSession,
} from './api.js';
import RecipeCard from './components/RecipeCard.jsx';
import MemoryPanel from './components/MemoryPanel.jsx';
import ChatList from './components/ChatList.jsx';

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
  const [sessionId, setSessionId] = useState(getSessionId);
  const [messages, setMessages] = useState([WELCOME]);
  const [sessions, setSessions] = useState([]);
  const [profile, setProfile] = useState(emptyProfile);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  // Vero mentre si carica una chat salvata (all'avvio o riaprendone una).
  const [opening, setOpening] = useState(true);
  // Su mobile chat salvate e memoria stanno in un pannello che si apre dal bottone "Memoria".
  const [memoryOpen, setMemoryOpen] = useState(false);
  const bottomRef = useRef(null);
  // La chat mostrata adesso: le risposte che arrivano tardi per un'altra chat si ignorano.
  const currentSession = useRef(sessionId);

  const refreshSessions = () =>
    fetchSessions(userId)
      .then((data) => setSessions(data.sessions))
      .catch(() => {});

  /** Mostra una chat salvata. All'avvio (`quiet`) un errore lascia solo il benvenuto. */
  async function openChat(id, { quiet = false } = {}) {
    currentSession.current = id;
    rememberSession(id);
    setSessionId(id);
    setMemoryOpen(false);
    setOpening(true);
    try {
      const chat = await fetchChat(userId, id);
      if (currentSession.current !== id) return;
      setMessages([WELCOME, ...(chat?.messages ?? [])]);
    } catch (err) {
      if (currentSession.current !== id) return;
      setMessages(quiet ? [WELCOME] : [WELCOME, { role: 'error', text: err.message }]);
    } finally {
      if (currentSession.current === id) setOpening(false);
    }
  }

  useEffect(() => {
    fetchProfile(userId)
      .then((data) => setProfile(data.profile))
      .catch(() => {});
    refreshSessions();
    // Dopo un ricaricamento della pagina si riprende la chat in corso.
    openChat(currentSession.current, { quiet: true });
  }, [userId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  async function send(text) {
    const message = text.trim();
    if (!message || loading || opening) return;

    const id = sessionId;
    setInput('');
    setLoading(true);
    setMessages((prev) => [...prev, { role: 'user', text: message }]);

    try {
      const data = await sendMessage(userId, id, message);
      setProfile(data.profile);
      refreshSessions();
      if (currentSession.current !== id) return;
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: data.reply, recipes: data.recipes },
      ]);
    } catch (err) {
      if (currentSession.current !== id) return;
      setMessages((prev) => [...prev, { role: 'error', text: err.message }]);
    } finally {
      setLoading(false);
    }
  }

  function startNewChat() {
    const id = newSessionId();
    currentSession.current = id;
    setSessionId(id);
    setMessages([WELCOME]);
    setOpening(false);
    setMemoryOpen(false);
  }

  async function forget() {
    if (!window.confirm('Vuoi cancellare tutto ciò che Verdò ricorda di te, chat comprese?')) return;
    try {
      await forgetUser(userId);
      setProfile(emptyProfile);
      setSessions([]);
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
          <button className="btn" onClick={startNewChat} disabled={loading}>
            Nuova chat
          </button>
        </div>

        <div className="drawer" id="memory-panel">
          <MemoryPanel profile={profile} onForget={forget} />
          <ChatList
            sessions={sessions}
            currentId={sessionId}
            disabled={loading}
            onOpen={(id) => openChat(id)}
          />
        </div>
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

          {messages.length === 1 && !opening && (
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
          <button
            className="btn primary"
            type="submit"
            disabled={loading || opening || !input.trim()}
          >
            Invia
          </button>
        </form>
      </main>
    </div>
  );
}
