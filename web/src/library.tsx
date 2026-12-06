export type CatalogSort = 'title' | 'title-desc' | 'newest' | 'oldest';

export type Genre = { id: string; title: string };

const LETTERS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));

type CatalogFiltersProps = {
  letter: string;
  genre: string;
  sort: CatalogSort;
  genres: Genre[];
  onLetter: (value: string) => void;
  onGenre: (value: string) => void;
  onSort: (value: CatalogSort) => void;
};

export function CatalogFilters({ letter, genre, sort, genres, onLetter, onGenre, onSort }: CatalogFiltersProps) {
  const alphabet = ['All', ...LETTERS, '#'];

  return (
    <div className="catalog-filters">
      <div className="filter-selects">
        <label htmlFor="library-genre-filter">Genre</label>
        <select id="library-genre-filter" value={genre} onChange={(event) => onGenre(event.target.value)}>
          <option value="">All genres</option>
          {genres.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title}
            </option>
          ))}
        </select>

        <label htmlFor="library-sort-filter">Sort by</label>
        <select id="library-sort-filter" value={sort} onChange={(event) => onSort(event.target.value as CatalogSort)}>
          <option value="title">Title A–Z</option>
          <option value="title-desc">Title Z–A</option>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
      </div>

      <nav className="alphabet" aria-label="Filter by first letter">
        {alphabet.map((value) => (
          <button
            key={value}
            type="button"
            title={`Show titles starting with ${value === 'All' ? 'any letter' : value}`}
            aria-pressed={letter === (value === 'All' ? '' : value)}
            onClick={() => onLetter(value === 'All' ? '' : value)}
          >
            {value}
          </button>
        ))}
      </nav>
    </div>
  );
}
