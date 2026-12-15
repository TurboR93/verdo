const dateFormat = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const timeFormat = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });

/** Oggi: l'ora. Altri giorni: la data. */
function when(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  const today = new Date().toDateString() === date.toDateString();
  return today ? timeFormat.format(date) : dateFormat.format(date);
}

/** Le chat salvate sul server: un clic riapre la conversazione. */
export default function ChatList({ sessions, currentId, disabled, onOpen }) {
  return (
    <section className="chat-list">
      <h2>Le tue chat</h2>

      {sessions.length === 0 ? (
        <p className="muted">Le conversazioni restano qui: puoi riaprirle quando vuoi.</p>
      ) : (
        <ul>
          {sessions.map((session) => {
            const current = session.id === currentId;
            return (
              <li key={session.id}>
                <button
                  className={`chat-item${current ? ' current' : ''}`}
                  onClick={() => onOpen(session.id)}
                  disabled={disabled || current}
                  aria-current={current ? 'true' : undefined}
                >
                  <span className="chat-title">{session.title}</span>
                  <span className="chat-date">{when(session.updatedAt)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
