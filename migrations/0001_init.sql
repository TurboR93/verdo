-- Memoria di Verdò online: una riga per utente, con profilo e chat in JSON.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Messaggi al giorno, per il tetto di spesa.
CREATE TABLE usage (
  day TEXT NOT NULL,
  who TEXT NOT NULL,
  messages INTEGER NOT NULL,
  PRIMARY KEY (day, who)
);
