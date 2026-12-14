const SECTIONS = [
  ['intolerances', 'Intolleranze'],
  ['dislikedIngredients', 'Non ti piace'],
  ['likedIngredients', 'Ti piace'],
  ['favoriteCuisines', 'Cucine preferite'],
  ['notes', 'Note'],
];

const DIETS = { vegan: 'Vegana', vegetarian: 'Vegetariana' };

/** Mostra all'utente cosa è salvato nella memoria a lungo termine. */
export default function MemoryPanel({ profile, onForget }) {
  const filled = SECTIONS.filter(([key]) => profile[key]?.length > 0);
  const isEmpty = !profile.diet && filled.length === 0;

  return (
    <section className="memory" id="memory-panel">
      <h2>Cosa ricordo di te</h2>

      {isEmpty ? (
        <p className="muted">
          Ancora nulla. Raccontami gusti e intolleranze: li terrò a mente per le prossime volte.
        </p>
      ) : (
        <>
          {profile.diet && (
            <div className="memory-group">
              <h3>Dieta</h3>
              <span className="tag">{DIETS[profile.diet]}</span>
            </div>
          )}
          {filled.map(([key, label]) => (
            <div className="memory-group" key={key}>
              <h3>{label}</h3>
              {profile[key].map((item) => (
                <span className="tag" key={item}>
                  {item}
                </span>
              ))}
            </div>
          ))}
          <button className="link" onClick={onForget}>
            Dimentica tutto
          </button>
        </>
      )}
    </section>
  );
}
