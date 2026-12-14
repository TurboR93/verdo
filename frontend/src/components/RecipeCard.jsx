export default function RecipeCard({ recipe }) {
  const tags = [
    recipe.readyInMinutes && `${recipe.readyInMinutes} min`,
    recipe.servings && `${recipe.servings} porzioni`,
    recipe.glutenFree && 'senza glutine',
  ].filter(Boolean);

  const body = (
    <>
      {recipe.image ? (
        <img src={recipe.image} alt="" loading="lazy" />
      ) : (
        <div className="card-placeholder" aria-hidden="true">🥗</div>
      )}
      <div className="card-body">
        <h3>{recipe.title}</h3>
        <p>{tags.join(' · ')}</p>
      </div>
    </>
  );

  return recipe.sourceUrl ? (
    <a className="card" href={recipe.sourceUrl} target="_blank" rel="noopener noreferrer">
      {body}
    </a>
  ) : (
    <div className="card">{body}</div>
  );
}
