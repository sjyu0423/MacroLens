import { useState, type FormEvent, type KeyboardEvent } from 'react'

type FoodItem = {
  id: number | string
  name: string
  brand?: string
  calories_100g?: number | null
  protein_100g?: number | null
  carbs_100g?: number | null
  fat_100g?: number | null
}

function formatMacro(value: number | null | undefined): string {
  const n = value ?? 0
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

function App() {
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<FoodItem[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')

  async function searchFoods() {
    const query = searchQuery.trim()
    if (!query) {
      setError('Enter a food to search.')
      setSearchResults([])
      return
    }

    setIsLoading(true)
    setError('')

    try {
      const response = await fetch(
        `https://calorieapiadmin.com/api/v1/search/foods?q=${encodeURIComponent(query)}`,
        {
          headers: {
            'X-API-Key': import.meta.env.VITE_CALORIE_API_KEY,
          },
        },
      )

      if (!response.ok) {
        throw new Error(`Search failed (${response.status})`)
      }

      const payload = await response.json()
      setSearchResults(Array.isArray(payload.data) ? payload.data : [])
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Network error. Please try again.'
      setError(message)
      setSearchResults([])
    } finally {
      setIsLoading(false)
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    void searchFoods()
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      void searchFoods()
    }
  }

  return (
    <div className="bg-black text-white h-screen overflow-y-auto p-8 max-w-2xl mx-auto">
      <header className="mb-8">
        <p className="text-xs tracking-[0.2em] uppercase text-zinc-500 mb-2">
          MacroLens
        </p>
        <h1 className="text-2xl font-medium tracking-tight text-white">
          Alpha Search
        </h1>
      </header>

      <form onSubmit={handleSubmit} className="mb-6">
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Search foods…"
          className="bg-zinc-900 border border-zinc-800 text-white px-4 py-3 rounded-lg w-full mb-4 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
          aria-label="Search foods"
        />
        <button
          type="submit"
          disabled={isLoading}
          className="w-full bg-white text-black font-medium px-4 py-3 rounded-lg hover:bg-zinc-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isLoading ? 'Searching…' : 'Search'}
        </button>
      </form>

      {error && (
        <p className="text-red-500 text-sm mb-4" role="alert">
          {error}
        </p>
      )}

      {isLoading && (
        <p className="text-zinc-500 text-sm mb-4">Loading results…</p>
      )}

      {!isLoading && searchResults.length === 0 && !error && (
        <p className="text-zinc-600 text-sm">No results yet.</p>
      )}

      <div>
        {searchResults.map((item) => (
          <article
            key={item.id}
            className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 mb-3"
          >
            <div className="flex items-start justify-between gap-3 mb-3">
              <h2 className="text-base font-medium text-white leading-snug">
                {item.name}
              </h2>
              {item.brand && (
                <span className="shrink-0 text-xs text-zinc-500">{item.brand}</span>
              )}
            </div>

            <p className="text-[11px] uppercase tracking-wider text-zinc-600 mb-2">
              per 100g
            </p>

            <div className="grid grid-cols-4 gap-2 text-sm">
              <div>
                <p className="text-zinc-500 text-xs mb-0.5">Calories</p>
                <p className="text-white font-medium tabular-nums">
                  {formatMacro(item.calories_100g)}
                </p>
              </div>
              <div>
                <p className="text-blue-400 text-xs mb-0.5">Protein</p>
                <p className="text-blue-400 font-medium tabular-nums">
                  {formatMacro(item.protein_100g)}g
                </p>
              </div>
              <div>
                <p className="text-green-400 text-xs mb-0.5">Carbs</p>
                <p className="text-green-400 font-medium tabular-nums">
                  {formatMacro(item.carbs_100g)}g
                </p>
              </div>
              <div>
                <p className="text-yellow-400 text-xs mb-0.5">Fat</p>
                <p className="text-yellow-400 font-medium tabular-nums">
                  {formatMacro(item.fat_100g)}g
                </p>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  )
}

export default App
