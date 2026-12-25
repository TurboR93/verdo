# AGENTIAI_SVILUPPO — Verdò

Chatbot che suggerisce ricette **plant-based** su misura. Un LLM conversa con l'utente per capirne
gusti e vincoli, cerca le ricette più pertinenti in una **RAG** costruita a partire dalle
[API Spoonacular](https://spoonacular.com/food-api) e le descrive in modo invitante.

**Provalo online: https://verdo.pages.dev** (demo con password, su richiesta)

## Avvio in locale

Servono Node.js 20+ e una chiave [Claude API](https://platform.claude.com/).

```bash
npm run setup                            # dipendenze di root, backend e frontend
cp backend/.env.example backend/.env     # poi inserisci la chiave Claude in backend/.env
npm run dev                              # backend su :3001, frontend su :5173
```

Su Windows il secondo comando è `copy backend\.env.example backend\.env`.

La RAG è già nel repository (`backend/data/recipes.json`, 92 ricette), quindi per usare la chat
non serve altro. `npm run ingest` serve solo per rifarla o per aggiungere ricette e richiede anche
una chiave [Spoonacular](https://spoonacular.com/food-api/console): basta il piano gratuito, che dà
50 punti al giorno, e un ingest completo ne consuma circa 17.

Apri http://localhost:5173. Stato del server e numero di ricette nella RAG:
http://localhost:3001/api/health.

Al primo avvio il backend scarica il modello di embedding (circa 25 MB), poi resta in cache. Il
download a volte si interrompe: il server riprova da solo. Per scaricarlo in anticipo:
`npm run prepare-model --prefix backend`.

## I pezzi del progetto

| Richiesta | Dove si trova | In breve |
|---|---|---|
| Front end in stile chat | `frontend/` (React + Vite) | Chat che riprende dopo un ricaricamento, elenco delle chat, schede ricetta con foto, pannello "Cosa ricordo di te" |
| Back end con AI integrata | `backend/` (Node.js + Express) | `src/api.js` contiene gli endpoint, `src/llm/agent.js` gestisce il dialogo con l'LLM |
| System prompt | `backend/src/llm/systemPrompt.js` | Ruolo, struttura dei dati, quando cercare, istruzioni di comportamento |
| RAG | `backend/src/rag/` | Ingest da Spoonacular, embedding, database vettoriale, tool dell'LLM |
| Sistema di memoria | `backend/src/memory/store.js` | Chat salvate e riapribili + profilo utente a lungo termine |
| Test | `backend/test/` | 96 controlli automatici, senza chiavi (vedi sotto) |
| Deploy | `functions/`, `wrangler.toml` | Online su Cloudflare Pages: https://verdo.pages.dev |
| Presentazione | [`docs/Presentazione_Verdo.pdf`](docs/Presentazione_Verdo.pdf) | PDF con le motivazioni delle scelte |

## La RAG

### 1. Ingest: da Spoonacular al database vettoriale

`backend/src/rag/ingest.js`, avviato da `npm run ingest` oppure dall'endpoint `POST /api/rag/ingest`.

```
Spoonacular ──▶ lista di ricette vegane ──▶ LLM: frase caratteristica ──▶ embedding ──▶ recipes.json
 (spoonacular.js)                             (ingest.js)                 (embeddings.js)  (vectorStore.js)
```

Per ogni ricetta viene salvato un documento con questa forma:

```json
{
  "id": 716426,
  "title": "Cauliflower, Brown Rice, and Vegetable Fried Rice",
  "sourceUrl": "https://…",
  "summary": "…",
  "phrase": "A light, colorful fried rice where cauliflower stands in for half the grains…",
  "ingredients": ["2 cups cooked brown rice", "…"],
  "instructions": ["Remove the cauliflower's tough stem…", "…"],
  "tags": ["side dish", "chinese", "gluten free", "vegan"],
  "readyInMinutes": 30,
  "servings": 8,
  "embedding": [0.0213, -0.132, 0.544, "…384 numeri"]
}
```

- La **frase caratteristica** la scrive l'LLM (sapori, consistenza, occasione): rende la ricerca
  più vicina al modo in cui le persone descrivono ciò che vogliono mangiare.
- L'**embedding** è calcolato su frase + titolo + tag + ingredienti con `all-MiniLM-L6-v2`,
  un modello che gira in locale dentro Node: nessuna chiave in più e nessun costo.

### 2. Ricerca: la RAG come function call

La ricerca **non** parte a ogni messaggio. `search_recipes` è un tool messo a disposizione del
modello (`backend/src/rag/tools.js`), ed è il modello a decidere quando chiamarlo:

1. Utente: «Cosa cucino stasera?» → richiesta vaga, l'LLM fa una domanda. Nessuna ricerca.
2. Utente: «Qualcosa di veloce con i ceci, mi piace l'indiano» → ora la richiesta è completa.
3. LLM → `search_recipes({ query: "quick creamy chickpea curry, indian flavors", max_ready_time: 30 })`
4. Il server trasforma la query in un vettore, trova le ricette più vicine (somiglianza del coseno)
   e le restituisce al modello, che le presenta all'utente.

Nel terminale del backend ogni chiamata è registrata con una riga `[tool] search_recipes {...}`:
utile per verificare che la RAG scatti nel momento giusto.

I tool sono tre: `search_recipes` (ricerca semantica), `get_recipe_details` (scheda completa di una
ricetta) e `update_user_profile` (scrittura nella memoria a lungo termine).

Sotto la risposta compaiono le schede delle sole ricette che il modello propone, non di tutte quelle
trovate. Il modello chiude la risposta con una riga `<schede>id, id</schede>`; il server la toglie
dal testo e mostra quelle ricette nell'ordine indicato, accettando solo id visti nella chat. Se la
riga manca, il server mostra tutte le ricette trovate nel turno e lo segnala nel terminale.

Alcuni vincoli sono imposti dal codice e non lasciati al solo prompt: nel database entrano solo
ricette vegane, e le intolleranze e gli ingredienti sgraditi salvati nel profilo vengono esclusi da
ogni ricerca, anche quando la ricetta usa un altro nome per lo stesso ingrediente (escludere
"coriander" esclude anche "cilantro", "eggplant" anche "aubergine").

Due correzioni ai dati di Spoonacular, applicate durante l'ingest:

- **Ricette non vegane.** Il filtro `diet=vegan` di Spoonacular a volte sbaglia (es. un curry con
  brodo d'ossa di manzo). L'ingest scarta le ricette con carne, pesce o gelatina tra gli ingredienti,
  salvo sostituti vegetali dichiarati ("vegan sausage"), e le elenca nel terminale.
- **Tempi sconosciuti.** Quando non conosce il tempo, Spoonacular scrive 45 minuti senza preparazione
  né cottura. In quel caso il tempo viene salvato come non indicato (`readyInMinutes: null`): la scheda
  non lo mostra e l'LLM non lo stima.

## La memoria

- **Conversazioni** — ogni chat è salvata per intero su disco: domande, risposte, orari e le schede
  mostrate a ogni risposta. Dopo un ricaricamento della pagina la chat in corso riprende da dove era
  rimasta, e dall'elenco «Le tue chat» si riapre una conversazione precedente (le ultime 30 per utente).
  All'LLM arrivano solo gli ultimi 20 messaggi, insieme alle ricette appena mostrate (così «dimmi di
  più sulla seconda» funziona): costo e tempi di risposta restano stabili anche nelle chat lunghe.
- **Profilo** — dieta, intolleranze, ingredienti graditi e sgraditi, cucine preferite, note.
  Lo aggiorna l'LLM quando l'utente rivela qualcosa di stabile, e vale anche nelle chat successive.

A ogni messaggio il backend inserisce un blocco `<memoria>` con profilo e ricette recenti prima del
testo dell'utente. I dati stanno in `backend/data/memory.json` in locale e in un database D1 online. L'utente e la chat in corso sono
riconosciuti da due id salvati nel `localStorage` del browser. «Dimentica tutto» cancella profilo e
chat.

## API del backend

| Metodo | Percorso | Descrizione |
|---|---|---|
| `POST` | `/api/chat` | `{ userId, sessionId, message }` → `{ reply, recipes, profile }` |
| `POST` | `/api/rag/ingest` | `{ query?, number?, offset?, force? }` → importa ricette da Spoonacular nella RAG. Su un server pubblico richiede l'header `x-admin-token`; su verdo.pages.dev è disattivato |
| `GET` | `/api/sessions/:userId` | Chat salvate, dalla più recente: titolo, date, numero di messaggi |
| `GET` | `/api/sessions/:userId/:sessionId` | Una chat completa, con le schede di ogni risposta (404 se non esiste) |
| `GET` | `/api/memory/:userId` | Profilo salvato |
| `DELETE` | `/api/memory/:userId` | Cancella profilo e conversazioni |
| `GET` | `/api/health` | Stato del server, chiavi, numero di ricette nella RAG |

## Test

```bash
npm test
```

Sono 96 controlli e girano in un paio di secondi. Non servono chiavi e non si spende niente: i test
usano file temporanei e ricette di prova, e non leggono le chiavi di `backend/.env`. Al posto
dell'API di Claude risponde un finto server locale con risposte preparate. I file sono in
`backend/test/`:

| File | Cosa controlla |
|---|---|
| `rag.test.js` | Ricerca semantica, filtri (tempo, ingredienti esclusi, allergie del profilo), errori dei tool, profilo, chat salvate (storico completo, titolo, elenco) |
| `filters.test.js` | Parole da evitare ("egg" esclude le uova ma non le melanzane) e sinonimi ("coriander" trova "cilantro"), scarto delle ricette non vegane, tempi segnaposto di Spoonacular |
| `cards.test.js` | Schede ricetta: in una chat completa compaiono solo le ricette proposte dal modello, e la chat riaperta le mostra uguali; un'allergia appena dichiarata vale già per la ricerca dello stesso turno |
| `cloudflare.test.js` | Le parti usate solo online: password, tetto giornaliero ai messaggi, un vettore per ogni ricetta |
| `api.test.js` | Il server vero su una porta libera: validazioni, messaggi d'errore, memoria, chat salvate (anche nel formato precedente) |

Serve il modello di embedding: se non è ancora in cache, il primo `npm test` lo scarica, riprovando
se il download cade. I file di test girano uno alla volta, così il modello non si scarica tre volte
in parallelo.

## Deploy su Cloudflare Pages

L'app è online su **https://verdo.pages.dev**. Cloudflare distribuisce il front end compilato e
risponde alle chiamate `/api` con `functions/api/[[path]].js`, che usa gli stessi endpoint del server
locale (`backend/src/api.js`). Cambiano solo i tre pezzi che su Cloudflare non hanno disco né Node:

| | In locale | Online |
|---|---|---|
| Chat e profili | `backend/data/memory.json` | database D1: restano anche dopo un nuovo deploy |
| Ricette | `backend/data/recipes.json` | lo stesso file, incluso nel pacchetto |
| Embedding | `all-MiniLM-L6-v2` dentro Node | `bge-small-en-v1.5` su Workers AI |

La scelta tra le due versioni è in `imports` di `backend/package.json`; il codice che le usa non cambia.

```bash
npm run deploy
```

Per pubblicarne una copia su un altro account servono, una volta sola: `npx wrangler@4.86.0 login`, il
progetto (`pages project create verdo`), il database (`d1 create verdo-db`, con l'id da scrivere in
`wrangler.toml`, poi `d1 migrations apply verdo-db --remote`) e la chiave Claude
(`pages secret put ANTHROPIC_API_KEY`, e se serve `ACCESS_PASSWORD`).

- **Accesso.** La demo chiede una password (segreto `ACCESS_PASSWORD`), controllata dal server su ogni chiamata;
  dopo 10 tentativi sbagliati si riprova il giorno dopo. Con `https://verdo.pages.dev/#password` si entra
  direttamente. In locale, o se il segreto non è impostato, l'accesso è libero.
- **Costi.** Il sito è raggiungibile da tutti e ogni messaggio si paga con la chiave del progetto. Online il modello è
  Claude Haiku 5.5 e c'è un tetto di 15 messaggi al giorno per visitatore e 300 in totale (valori in
  `wrangler.toml`). Conviene anche un limite di spesa nella console Anthropic.
- **Motori di ricerca.** La demo non è indicizzata (`noindex` in `frontend/index.html` e `frontend/public/_headers`).
- **Ricette nuove.** Online la RAG è di sola lettura e l'ingest è disattivato: si fa in locale, poi si
  ricalcolano i vettori con `embed-cloudflare` (istruzioni in `backend/src/scripts/embedCloudflare.js`)
  e si rifà il deploy. Un test segnala se manca il vettore di qualche ricetta.

`render.yaml` resta come alternativa: lo stesso progetto può girare su Render come un solo servizio Node
(**New → Blueprint**). Sul piano gratuito si addormenta dopo 15 minuti e la memoria si azzera a ogni riavvio.

## Configurazione

In `backend/.env` (vedi `.env.example`): `ANTHROPIC_MODEL` per cambiare modello
(`claude-opus-5-5` predefinito; `claude-haiku-5-5` costa molto meno ed è adatto alle prove),
`ANTHROPIC_EFFORT` per la profondità di ragionamento, `RAG_MIN_SCORE` per la soglia di pertinenza,
`ANTHROPIC_FALLBACKS=off` per disattivare il modello di riserva in caso di rifiuto.

## Possibili sviluppi

- Database vettoriale (per esempio PostgreSQL con pgvector) per le ricette, al posto del file JSON.
- Risposta in streaming, parola per parola.
- Riassunto automatico dei messaggi più vecchi invece della semplice finestra scorrevole.
- Modello di embedding multilingue, per cercare direttamente in italiano.
