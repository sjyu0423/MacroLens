import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react'
import { Camera, Loader2, Mic, Search } from 'lucide-react'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from './lib/supabase'

type FoodItem = {
  id: number | string
  name: string
  brand?: string
  calories_100g?: number | null
  protein_100g?: number | null
  carbs_100g?: number | null
  fat_100g?: number | null
}

const MEAL_SLOT_NAMES = [
  'Meal 1',
  'Meal 2',
  'Meal 3',
  'Meal 4',
  'Meal 5',
  'Meal 6',
] as const

type MealSlotName = (typeof MEAL_SLOT_NAMES)[number]

function normalizeMealSlot(value: unknown): MealSlotName {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if ((MEAL_SLOT_NAMES as readonly string[]).includes(trimmed)) {
      return trimmed as MealSlotName
    }
    const asNumber = Number(trimmed.replace(/meal\s*/i, ''))
    if (asNumber >= 1 && asNumber <= 6) {
      return MEAL_SLOT_NAMES[asNumber - 1]
    }
  }
  if (typeof value === 'number' && value >= 1 && value <= 6) {
    return MEAL_SLOT_NAMES[value - 1]
  }
  return 'Meal 1'
}

type LoggedItem = {
  id: string | number
  name: string
  weight: number
  calories: number
  protein: number
  carbs: number
  fat: number
  meal_slot: MealSlotName
  ingredients?: LoggedIngredient[]
}

type LoggedIngredient = {
  name: string
  weight: number
}

type CustomMealIngredient = {
  name: string
  weight: number
  calories: number
  protein: number
  carbs: number
  fat: number
  baseWeight: number
  baseCalories: number
  baseProtein: number
  baseCarbs: number
  baseFat: number
}

/** Sanitized past-log item for the Copy Past Meal browser (no id/created_at/meal_slot). */
type PastMealBrowseItem = {
  name: string
  weight: number
  calories: number
  protein: number
  carbs: number
  fat: number
}

function mealSlotNumber(value: unknown): number {
  return MEAL_SLOT_NAMES.indexOf(normalizeMealSlot(value)) + 1
}

function parseLoggedIngredients(value: unknown): LoggedIngredient[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined
  const items = value
    .map((raw) => {
      if (!raw || typeof raw !== 'object') return null
      const record = raw as { name?: unknown; weight?: unknown }
      const name = String(record.name ?? '').trim()
      const weight = Number(record.weight)
      if (!name || !Number.isFinite(weight)) return null
      return { name, weight: Number(weight.toFixed(1)) }
    })
    .filter((item): item is LoggedIngredient => item !== null)
  return items.length > 0 ? items : undefined
}

function formatIngredientSubtitle(ingredients: LoggedIngredient[]): string {
  return ingredients
    .map((ing) => `${ing.weight.toFixed(0)}g ${ing.name}`)
    .join(', ')
}

type CustomMealDraft = {
  recipeName: string
  ingredients: CustomMealIngredient[]
  totals: {
    weight: number
    calories: number
    protein: number
    carbs: number
    fat: number
  }
}

function sumRecipeTotals(ingredients: CustomMealIngredient[]) {
  return ingredients.reduce(
    (acc, ing) => ({
      weight: acc.weight + ing.weight,
      calories: acc.calories + ing.calories,
      protein: acc.protein + ing.protein,
      carbs: acc.carbs + ing.carbs,
      fat: acc.fat + ing.fat,
    }),
    { weight: 0, calories: 0, protein: 0, carbs: 0, fat: 0 },
  )
}

function scaleIngredientToWeight(
  ingredient: CustomMealIngredient,
  nextWeight: number,
): CustomMealIngredient {
  const weight =
    Number.isFinite(nextWeight) && nextWeight > 0 ? nextWeight : 0.1
  const baseWeight = ingredient.baseWeight > 0 ? ingredient.baseWeight : 1
  const scale = weight / baseWeight
  return {
    ...ingredient,
    weight: Number(weight.toFixed(1)),
    calories: Number((ingredient.baseCalories * scale).toFixed(1)),
    protein: Number((ingredient.baseProtein * scale).toFixed(1)),
    carbs: Number((ingredient.baseCarbs * scale).toFixed(1)),
    fat: Number((ingredient.baseFat * scale).toFixed(1)),
  }
}

type DailyLogRow = {
  id: string
  created_at: string
  name: string
  weight: number | string
  calories: number | string
  protein: number | string
  carbs: number | string
  fat: number | string
  meal_slot?: string | number | null
  ingredients?: unknown
}

type SpeechRecognitionLike = {
  continuous: boolean
  interimResults: boolean
  lang: string
  start: () => void
  stop: () => void
  onresult:
    | ((event: {
        resultIndex: number
        results: ArrayLike<
          ArrayLike<{ transcript: string }> & { isFinal?: boolean }
        >
      }) => void)
    | null
  onerror: ((event?: { error?: string }) => void) | null
  onend: (() => void) | null
}

function scaleMacroValue(
  baseline: number | null | undefined,
  weight: number,
): number {
  return Number((((baseline ?? 0) * weight) / 100).toFixed(1))
}

function scaleMacro(
  baseline: number | null | undefined,
  weight: number,
): string {
  return scaleMacroValue(baseline, weight).toFixed(1)
}

function mapRowToLoggedItem(row: DailyLogRow): LoggedItem {
  return {
    id: row.id,
    name: row.name,
    weight: Number(row.weight),
    calories: Number(row.calories),
    protein: Number(row.protein),
    carbs: Number(row.carbs),
    fat: Number(row.fat),
    meal_slot: normalizeMealSlot(row.meal_slot),
    ingredients: parseLoggedIngredients(row.ingredients),
  }
}

function sumLoggedTotals(items: LoggedItem[]) {
  return items.reduce(
    (acc, item) => ({
      calories: acc.calories + item.calories,
      protein: acc.protein + item.protein,
      carbs: acc.carbs + item.carbs,
      fat: acc.fat + item.fat,
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 },
  )
}

const TARGETS_STORAGE_KEY = 'macrolens-macro-targets'

type DailyTargets = {
  calories: number
  protein: number
  carbs: number
  fat: number
}

const DEFAULT_DAILY_TARGETS: DailyTargets = {
  calories: 2500,
  protein: 200,
  carbs: 250,
  fat: 70,
}

function normalizeDailyTargets(raw: Partial<DailyTargets> | null | undefined): DailyTargets {
  return {
    calories: Number(raw?.calories) || DEFAULT_DAILY_TARGETS.calories,
    protein: Number(raw?.protein) || DEFAULT_DAILY_TARGETS.protein,
    carbs: Number(raw?.carbs) || DEFAULT_DAILY_TARGETS.carbs,
    fat: Number(raw?.fat) || DEFAULT_DAILY_TARGETS.fat,
  }
}

function loadTargetsFromStorage(): DailyTargets {
  try {
    const raw = localStorage.getItem(TARGETS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_DAILY_TARGETS }
    const parsed = JSON.parse(raw) as Partial<DailyTargets> & {
      targetCalories?: number
      targetProtein?: number
      targetCarbs?: number
      targetFat?: number
    }
    // Support legacy localStorage keys from earlier builds.
    return normalizeDailyTargets({
      calories: parsed.calories ?? parsed.targetCalories,
      protein: parsed.protein ?? parsed.targetProtein,
      carbs: parsed.carbs ?? parsed.targetCarbs,
      fat: parsed.fat ?? parsed.targetFat,
    })
  } catch {
    return { ...DEFAULT_DAILY_TARGETS }
  }
}

function formatLocalDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function todayLocalDate(): string {
  return formatLocalDate(new Date())
}

function shiftLocalDate(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  date.setDate(date.getDate() + days)
  return formatLocalDate(date)
}

function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y, m - 1, d)
}

function getRelativeDateText(selectedDate: string): string {
  const selected = parseLocalDate(selectedDate)
  const today = parseLocalDate(todayLocalDate())
  const diffMs = today.getTime() - selected.getTime()
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24))

  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  if (diffDays > 1 && diffDays <= 6) return `${diffDays} days ago`
  if (diffDays === 7) return '1 week ago'
  if (diffDays > 7) {
    const weeks = Math.floor(diffDays / 7)
    return weeks === 1 ? '1 week ago' : `${weeks} weeks ago`
  }
  // Future dates
  if (diffDays === -1) return 'Tomorrow'
  if (diffDays < -1) return `${Math.abs(diffDays)} days ahead`
  return ''
}

/** Inclusive local-day bounds as ISO strings for timestamptz filtering. */
function localDayBounds(dateStr: string): { start: string; end: string } {
  const [y, m, d] = dateStr.split('-').map(Number)
  const start = new Date(y, m - 1, d, 0, 0, 0, 0)
  const end = new Date(y, m - 1, d + 1, 0, 0, 0, 0)
  return { start: start.toISOString(), end: end.toISOString() }
}

function localNoonISO(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y, m - 1, d, 12, 0, 0, 0).toISOString()
}

function TargetSettingsModal({
  draft,
  isSaving,
  error,
  onChange,
  onClose,
  onSave,
}: {
  draft: DailyTargets
  isSaving: boolean
  error: string
  onChange: (next: DailyTargets) => void
  onClose: () => void
  onSave: () => void
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="target-settings-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-zinc-900 border border-zinc-800 rounded-xl p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2
            id="target-settings-title"
            className="text-sm font-medium tracking-wide text-zinc-200"
          >
            Daily Targets
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-zinc-500 hover:text-white transition-colors"
          >
            Close
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 mb-4">
          <label className="text-xs text-zinc-500">
            Calories
            <input
              type="number"
              min={1}
              value={draft.calories}
              onChange={(e) =>
                onChange({
                  ...draft,
                  calories: Math.max(1, Number(e.target.value) || 1),
                })
              }
              className="mt-1 w-full bg-zinc-950 border border-zinc-800 text-white px-3 py-2 rounded-md text-sm tabular-nums focus:outline-none focus:border-zinc-600"
            />
          </label>
          <label className="text-xs text-blue-400">
            Protein (g)
            <input
              type="number"
              min={1}
              value={draft.protein}
              onChange={(e) =>
                onChange({
                  ...draft,
                  protein: Math.max(1, Number(e.target.value) || 1),
                })
              }
              className="mt-1 w-full bg-zinc-950 border border-zinc-800 text-white px-3 py-2 rounded-md text-sm tabular-nums focus:outline-none focus:border-zinc-600"
            />
          </label>
          <label className="text-xs text-green-400">
            Carbs (g)
            <input
              type="number"
              min={1}
              value={draft.carbs}
              onChange={(e) =>
                onChange({
                  ...draft,
                  carbs: Math.max(1, Number(e.target.value) || 1),
                })
              }
              className="mt-1 w-full bg-zinc-950 border border-zinc-800 text-white px-3 py-2 rounded-md text-sm tabular-nums focus:outline-none focus:border-zinc-600"
            />
          </label>
          <label className="text-xs text-yellow-400">
            Fat (g)
            <input
              type="number"
              min={1}
              value={draft.fat}
              onChange={(e) =>
                onChange({
                  ...draft,
                  fat: Math.max(1, Number(e.target.value) || 1),
                })
              }
              className="mt-1 w-full bg-zinc-950 border border-zinc-800 text-white px-3 py-2 rounded-md text-sm tabular-nums focus:outline-none focus:border-zinc-600"
            />
          </label>
        </div>

        {error && (
          <p className="text-xs text-red-400 mb-3" role="alert">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={onSave}
          disabled={isSaving}
          className="w-full bg-white text-black font-medium px-4 py-2.5 rounded-lg text-sm hover:bg-zinc-200 transition-colors disabled:opacity-50"
        >
          {isSaving ? 'Saving…' : 'Save Targets'}
        </button>
      </div>
    </div>
  )
}

function MacroProgressRow({
  label,
  actual,
  target,
  unit,
  barClass,
  labelClass,
}: {
  label: string
  actual: number
  target: number
  unit: string
  barClass: string
  labelClass: string
}) {
  const safeTarget = target > 0 ? target : 1
  const pct = (actual / safeTarget) * 100
  const barWidth = Math.min(pct, 100)
  const overBudget = actual > target
  const remaining = target - actual

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 mb-1">
        <p className={`text-xs ${labelClass}`}>{label}</p>
        <p className="text-xs text-zinc-400 tabular-nums">
          <span className={overBudget ? 'text-red-400' : 'text-white'}>
            {actual.toFixed(0)}
            {unit}
          </span>
          {' / '}
          {target}
          {unit}
          <span className={overBudget ? 'text-red-400' : 'text-zinc-500'}>
            {' '}
            (
            {overBudget
              ? `${Math.abs(remaining).toFixed(0)}${unit} over`
              : `${remaining.toFixed(0)}${unit} remaining`}
            )
          </span>
        </p>
      </div>
      <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${
            overBudget ? 'bg-red-500' : barClass
          }`}
          style={{ width: `${barWidth}%` }}
        />
      </div>
    </div>
  )
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [loginEmail, setLoginEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isSigningIn, setIsSigningIn] = useState(false)
  const [authError, setAuthError] = useState('')

  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<FoodItem[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')

  const [rawInput, setRawInput] = useState('')
  const [selectedImageBase64, setSelectedImageBase64] = useState<string | null>(
    null,
  )
  const [isListening, setIsListening] = useState(false)
  const [isProcessingLLM, setIsProcessingLLM] = useState(false)
  const [isReadingImage, setIsReadingImage] = useState(false)
  const [parsedWeight, setParsedWeight] = useState(100)
  const [cardWeights, setCardWeights] = useState<Record<string, number>>({})
  const [dailyLog, setDailyLog] = useState<LoggedItem[]>([])
  const [isSyncingLog, setIsSyncingLog] = useState(false)
  const [selectedDate, setSelectedDate] = useState(() => todayLocalDate())
  const [dailyTargets, setDailyTargets] = useState<DailyTargets>({
    ...DEFAULT_DAILY_TARGETS,
  })
  const [targetDraft, setTargetDraft] = useState<DailyTargets>({
    ...DEFAULT_DAILY_TARGETS,
  })
  const [showEditTargets, setShowEditTargets] = useState(false)
  const [isSavingTargets, setIsSavingTargets] = useState(false)
  const [targetsError, setTargetsError] = useState('')
  const [verseText, setVerseText] = useState('')
  const [verseReference, setVerseReference] = useState('')
  const [isFetchingVerse, setIsFetchingVerse] = useState(true)
  const [activeRecipePreview, setActiveRecipePreview] =
    useState<CustomMealDraft | null>(null)
  const [currentView, setCurrentView] = useState<'dashboard' | 'add_food'>(
    'dashboard',
  )
  const [dashboardMode, setDashboardMode] = useState<'daily' | 'weekly'>('daily')
  const [weeklyDaySummaries, setWeeklyDaySummaries] = useState<
    {
      date: string
      calories: number
      protein: number
      carbs: number
      fat: number
    }[]
  >([])
  const [isFetchingWeekly, setIsFetchingWeekly] = useState(false)
  const [activeMealSlot, setActiveMealSlot] = useState(1)
  const [showCopyPastMeal, setShowCopyPastMeal] = useState(false)
  const [copyPastDate, setCopyPastDate] = useState(() =>
    shiftLocalDate(todayLocalDate(), -1),
  )
  const [isFetchingPastMeal, setIsFetchingPastMeal] = useState(false)
  const [copyPastError, setCopyPastError] = useState('')
  const [pastDayMeals, setPastDayMeals] = useState<
    Record<number, PastMealBrowseItem[]>
  >({})
  const [recentMeals, setRecentMeals] = useState<LoggedItem[]>([])
  const [isFetchingRecentMeals, setIsFetchingRecentMeals] = useState(false)
  const [expandedMeals, setExpandedMeals] = useState<
    Record<MealSlotName, boolean>
  >({
    'Meal 1': true,
    'Meal 2': false,
    'Meal 3': false,
    'Meal 4': false,
    'Meal 5': false,
    'Meal 6': false,
  })

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const dictationBaseRef = useRef('')
  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const activeMealSlotName = MEAL_SLOT_NAMES[activeMealSlot - 1] ?? 'Meal 1'

  const dailyTotals = dailyLog.reduce(
    (acc, item) => ({
      calories: acc.calories + item.calories,
      protein: acc.protein + item.protein,
      carbs: acc.carbs + item.carbs,
      fat: acc.fat + item.fat,
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 },
  )

  const weeklyTotals = weeklyDaySummaries.reduce(
    (acc, day) => ({
      calories: acc.calories + day.calories,
      protein: acc.protein + day.protein,
      carbs: acc.carbs + day.carbs,
      fat: acc.fat + day.fat,
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 },
  )

  const weeklyAverages = {
    calories: weeklyTotals.calories / 7,
    protein: weeklyTotals.protein / 7,
    carbs: weeklyTotals.carbs / 7,
    fat: weeklyTotals.fat / 7,
  }

  const weeklyCalorieMax = Math.max(
    ...weeklyDaySummaries.map((day) => day.calories),
    dailyTargets.calories,
    1,
  )

  const progressTotals =
    dashboardMode === 'weekly' ? weeklyAverages : dailyTotals

  const logsByMealSlot = MEAL_SLOT_NAMES.reduce(
    (acc, slot) => {
      acc[slot] = dailyLog.filter(
        (entry) => normalizeMealSlot(entry.meal_slot) === slot,
      )
      return acc
    },
    {} as Record<MealSlotName, LoggedItem[]>,
  )

  useEffect(() => {
    const saved = loadTargetsFromStorage()
    setDailyTargets(saved)
    setTargetDraft(saved)
  }, [])

  useEffect(() => {
    let cancelled = false

    fetch('https://corsproxy.io/?https://labs.bible.org/api/?passage=votd&type=json')
      .then((res) => {
        if (!res.ok) throw new Error('API failed')
        return res.json()
      })
      .then((data) => {
        if (cancelled) return
        const v = data[0] // Extract from the array
        // Strip out any HTML formatting tags (like <b>) the API occasionally includes
        const cleanText = String(v.text ?? '').replace(/<[^>]*>?/gm, '')
        setVerseText(cleanText)
        setVerseReference(`${v.bookname} ${v.chapter}:${v.verse}`)
      })
      .catch((err) => {
        console.error('Verse fetch error:', err)
        if (cancelled) return
        // Fallback so the UI never appears broken
        setVerseText('I can do all things through Christ who strengthens me.')
        setVerseReference('Philippians 4:13')
      })
      .finally(() => {
        if (!cancelled) setIsFetchingVerse(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    localStorage.setItem(TARGETS_STORAGE_KEY, JSON.stringify(dailyTargets))
  }, [dailyTargets])

  useEffect(() => {
    if (!session || !isSupabaseConfigured || !supabase) return

    let cancelled = false

    async function fetchUserTargets() {
      const { data, error: fetchError } = await supabase!
        .from('user_targets')
        .select('calories, protein, carbs, fat')
        .limit(1)
        .maybeSingle()

      if (cancelled) return

      if (fetchError) {
        // Keep local defaults / cached targets if the table isn't ready yet.
        console.warn('Failed to fetch user_targets:', fetchError.message)
        return
      }

      if (data) {
        const next = normalizeDailyTargets(data as Partial<DailyTargets>)
        setDailyTargets(next)
        setTargetDraft(next)
      }
    }

    void fetchUserTargets()

    return () => {
      cancelled = true
    }
  }, [session])

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setAuthLoading(false)
      return
    }

    let cancelled = false

    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return
      setSession(data.session)
      setAuthLoading(false)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      setAuthLoading(false)
    })

    return () => {
      cancelled = true
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!session || !isSupabaseConfigured || !supabase) {
      setDailyLog([])
      return
    }

    let cancelled = false

    async function loadDailyLogs() {
      setIsSyncingLog(true)
      const { start, end } = localDayBounds(selectedDate)
      const { data, error: fetchError } = await supabase!
        .from('daily_logs')
        .select('*')
        .gte('created_at', start)
        .lt('created_at', end)
        .order('created_at', { ascending: false })

      if (cancelled) return

      if (fetchError) {
        setError(`Failed to load daily logs: ${fetchError.message}`)
      } else {
        setDailyLog((data as DailyLogRow[] | null)?.map(mapRowToLoggedItem) ?? [])
      }

      setIsSyncingLog(false)
    }

    void loadDailyLogs()

    return () => {
      cancelled = true
    }
  }, [session, selectedDate])

  useEffect(() => {
    if (
      dashboardMode !== 'weekly' ||
      !session ||
      !isSupabaseConfigured ||
      !supabase
    ) {
      if (dashboardMode !== 'weekly') {
        setWeeklyDaySummaries([])
        setIsFetchingWeekly(false)
      }
      return
    }

    let cancelled = false

    async function fetchWeeklyLogs() {
      setIsFetchingWeekly(true)

      const startDate = shiftLocalDate(selectedDate, -6)
      const start = new Date(`${startDate}T00:00:00`).toISOString()
      const end = new Date(`${selectedDate}T23:59:59.999`).toISOString()

      const { data, error: fetchError } = await supabase!
        .from('daily_logs')
        .select('*')
        .gte('created_at', start)
        .lte('created_at', end)
        .order('created_at', { ascending: true })

      if (cancelled) return

      if (fetchError) {
        setError(`Failed to load weekly logs: ${fetchError.message}`)
        setWeeklyDaySummaries([])
        setIsFetchingWeekly(false)
        return
      }

      const rows = (data as DailyLogRow[] | null) ?? []
      const weekDates = Array.from({ length: 7 }, (_, i) =>
        shiftLocalDate(selectedDate, -6 + i),
      )
      const totalsByDate: Record<
        string,
        { calories: number; protein: number; carbs: number; fat: number }
      > = Object.fromEntries(
        weekDates.map((date) => [
          date,
          { calories: 0, protein: 0, carbs: 0, fat: 0 },
        ]),
      )

      for (const row of rows) {
        const dayKey = formatLocalDate(new Date(row.created_at))
        if (!totalsByDate[dayKey]) continue
        totalsByDate[dayKey].calories += Number(row.calories) || 0
        totalsByDate[dayKey].protein += Number(row.protein) || 0
        totalsByDate[dayKey].carbs += Number(row.carbs) || 0
        totalsByDate[dayKey].fat += Number(row.fat) || 0
      }

      setWeeklyDaySummaries(
        weekDates.map((date) => ({
          date,
          ...totalsByDate[date],
        })),
      )
      setIsFetchingWeekly(false)
    }

    void fetchWeeklyLogs()

    return () => {
      cancelled = true
    }
  }, [dashboardMode, session, selectedDate])

  useEffect(() => {
    setCardWeights(
      Object.fromEntries(
        searchResults.map((item) => [String(item.id), parsedWeight]),
      ),
    )
  }, [searchResults, parsedWeight])

  useEffect(() => {
    if (
      currentView !== 'add_food' ||
      !session ||
      !isSupabaseConfigured ||
      !supabase
    ) {
      return
    }

    let cancelled = false

    async function fetchRecentMeals() {
      setIsFetchingRecentMeals(true)
      const { data, error: fetchError } = await supabase!
        .from('daily_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50)

      if (cancelled) return

      if (fetchError) {
        console.warn('Failed to fetch recent meals:', fetchError.message)
        setRecentMeals([])
        setIsFetchingRecentMeals(false)
        return
      }

      const rows = (data as DailyLogRow[] | null)?.map(mapRowToLoggedItem) ?? []
      const seen = new Set<string>()
      const unique: LoggedItem[] = []
      for (const row of rows) {
        const key = row.name.trim().toLowerCase()
        if (!key || seen.has(key)) continue
        seen.add(key)
        unique.push(row)
        if (unique.length >= 12) break
      }

      setRecentMeals(unique)
      setIsFetchingRecentMeals(false)
    }

    void fetchRecentMeals()

    return () => {
      cancelled = true
    }
  }, [currentView, session])

  async function handleSignIn(e: FormEvent) {
    e.preventDefault()
    if (!supabase) {
      setAuthError(
        'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY to .env.local.',
      )
      return
    }

    const email = loginEmail.trim()
    if (!email || !password) {
      setAuthError('Enter your email and password to sign in.')
      return
    }

    setIsSigningIn(true)
    setAuthError('')

    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    })

    setIsSigningIn(false)

    if (signInError) {
      setAuthError(signInError.message)
    }
  }

  async function handleSignOut() {
    if (!supabase) return
    setError('')
    await supabase.auth.signOut()
    setDailyLog([])
    setSearchResults([])
  }

  function openTargetSettings() {
    setTargetDraft(dailyTargets)
    setTargetsError('')
    setShowEditTargets(true)
  }

  async function saveDailyTargets() {
    const next = normalizeDailyTargets(targetDraft)
    setIsSavingTargets(true)
    setTargetsError('')

    if (!isSupabaseConfigured || !supabase || !session?.user?.id) {
      setDailyTargets(next)
      setIsSavingTargets(false)
      setShowEditTargets(false)
      return
    }

    const userId = session.user.id
    const payload = {
      calories: next.calories,
      protein: next.protein,
      carbs: next.carbs,
      fat: next.fat,
    }

    const { data: existing, error: lookupError } = await supabase
      .from('user_targets')
      .select('id')
      .eq('user_id', userId)
      .maybeSingle()

    if (lookupError) {
      setIsSavingTargets(false)
      setTargetsError(`Failed to save targets: ${lookupError.message}`)
      return
    }

    const { error: writeError } = existing?.id
      ? await supabase
          .from('user_targets')
          .update(payload)
          .eq('id', existing.id)
      : await supabase.from('user_targets').insert({
          ...payload,
          user_id: userId,
        })

    setIsSavingTargets(false)

    if (writeError) {
      setTargetsError(`Failed to save targets: ${writeError.message}`)
      return
    }

    setDailyTargets(next)
    setShowEditTargets(false)
  }

  async function searchFoods(query: string) {
    const q = query.trim()
    if (!q) {
      setError('Enter a food to search.')
      setSearchResults([])
      return
    }

    setIsLoading(true)
    setError('')

    try {
      const response = await fetch('/api/searchFoods', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ q }),
      })

      if (!response.ok) {
        throw new Error(`Search failed (${response.status})`)
      }

      const payload = await response.json()
      setSearchResults(Array.isArray(payload.data) ? payload.data : [])
      setSearchQuery(q)
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Network error. Please try again.'
      setError(message)
      setSearchResults([])
    } finally {
      setIsLoading(false)
    }
  }

  async function processInput(text?: string, imageDataUrl?: string | null) {
    const input = (text ?? rawInput).trim()
    const image =
      imageDataUrl !== undefined ? imageDataUrl : selectedImageBase64

    if (!input && !image) {
      setError('Type, dictate, or photograph a meal first.')
      return
    }

    setIsProcessingLLM(true)
    setError('')
    setActiveRecipePreview(null)

    const systemContent =
      'You are a precise sports nutritionist. Estimate nutrition for home-cooked meals and ingredient lists. Return strictly a JSON object with: recipeName (string, short meal title), ingredients (array of objects each with name, weight in grams, calories, protein, carbs, fat), and totals (object summing weight, calories, protein, carbs, fat across all ingredients). Use realistic USDA-style estimates. Do not include any other keys or commentary.'

    let userContent: string | Array<{ type: string; text?: string; image_url?: { url: string } }>
    if (image && input) {
      userContent = [
        {
          type: 'text',
          text: `Here is context about the image from the user: ${input}. Use this to create a high-precision estimation. Return the same itemized JSON format.`,
        },
        {
          type: 'image_url',
          image_url: { url: image },
        },
      ]
    } else if (image) {
      userContent = [
        {
          type: 'text',
          text: 'Estimate the food items and gram weights in this image. Return the response in the exact same itemized JSON format as requested previously.',
        },
        {
          type: 'image_url',
          image_url: { url: image },
        },
      ]
    } else {
      userContent = input
    }

    try {
      const response = await fetch('/api/parseFood', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages: [
            {
              role: 'system',
              content: systemContent,
            },
            { role: 'user', content: userContent },
          ],
        }),
      })

      if (!response.ok) {
        throw new Error(`Recipe calculation failed (${response.status})`)
      }

      const payload = await response.json()
      const content = payload.choices?.[0]?.message?.content
      if (!content || typeof content !== 'string') {
        throw new Error('LLM returned an empty response.')
      }

      const parsed = JSON.parse(content) as {
        recipeName?: string
        ingredients?: Array<Partial<CustomMealIngredient>>
        totals?: Partial<CustomMealDraft['totals']>
      }

      const ingredients: CustomMealIngredient[] = Array.isArray(parsed.ingredients)
        ? parsed.ingredients.map((ing) => {
            const weight = Number(ing.weight) || 0
            const calories = Number(ing.calories) || 0
            const protein = Number(ing.protein) || 0
            const carbs = Number(ing.carbs) || 0
            const fat = Number(ing.fat) || 0
            return {
              name: String(ing.name ?? 'Ingredient').trim() || 'Ingredient',
              weight,
              calories,
              protein,
              carbs,
              fat,
              baseWeight: weight > 0 ? weight : 1,
              baseCalories: calories,
              baseProtein: protein,
              baseCarbs: carbs,
              baseFat: fat,
            }
          })
        : []

      const draft: CustomMealDraft = {
        recipeName:
          String(parsed.recipeName ?? 'Custom meal').trim() || 'Custom meal',
        ingredients,
        totals: sumRecipeTotals(ingredients),
      }

      if (!ingredients.length || draft.totals.weight <= 0) {
        throw new Error(
          image
            ? 'Could not estimate a valid recipe from that meal.'
            : 'Could not calculate a valid recipe from that description.',
        )
      }

      setActiveRecipePreview(draft)
      setRawInput('')
      setSelectedImageBase64(null)
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'LLM processing failed.'
      setError(message)
    } finally {
      setIsProcessingLLM(false)
    }
  }

  function handleImageSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    // Reset so the same photo can be re-selected later.
    e.target.value = ''
    if (!file) return

    if (!file.type.startsWith('image/')) {
      setError('Please choose an image file.')
      return
    }

    setIsReadingImage(true)
    setError('')

    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result
      if (typeof result !== 'string' || !result.startsWith('data:')) {
        setIsReadingImage(false)
        setError('Could not read that image.')
        return
      }

      setSelectedImageBase64(result)
      setIsReadingImage(false)
    }
    reader.onerror = () => {
      setIsReadingImage(false)
      setError('Could not read that image.')
    }
    reader.readAsDataURL(file)
  }

  function clearSelectedImage() {
    setSelectedImageBase64(null)
  }

  function toggleListening() {
    const SpeechRecognitionCtor =
      (
        window as unknown as {
          SpeechRecognition?: new () => SpeechRecognitionLike
          webkitSpeechRecognition?: new () => SpeechRecognitionLike
        }
      ).SpeechRecognition ||
      (
        window as unknown as {
          webkitSpeechRecognition?: new () => SpeechRecognitionLike
        }
      ).webkitSpeechRecognition

    if (!SpeechRecognitionCtor) {
      setError('Speech recognition is not supported in this browser.')
      return
    }

    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop()
      setIsListening(false)
      return
    }

    const recognition = new SpeechRecognitionCtor()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = 'en-US'

    // Preserve any text already in the AI meal input, then append live speech.
    dictationBaseRef.current = rawInput.trim()

    recognition.onresult = (event) => {
      let spoken = ''
      for (let i = 0; i < event.results.length; i++) {
        spoken += event.results[i]?.[0]?.transcript ?? ''
      }
      spoken = spoken.trim()
      if (!spoken) return

      const base = dictationBaseRef.current
      setRawInput(base ? `${base} ${spoken}` : spoken)
    }

    recognition.onerror = (event) => {
      setIsListening(false)
      recognitionRef.current = null
      if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
        setError('Microphone access was denied. Allow mic permissions and try again.')
      }
    }

    recognition.onend = () => {
      setIsListening(false)
      recognitionRef.current = null
    }

    recognitionRef.current = recognition
    try {
      recognition.start()
      setIsListening(true)
      setError('')
    } catch {
      setIsListening(false)
      recognitionRef.current = null
      setError('Could not start voice dictation. Please try again.')
    }
  }

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault()
    setParsedWeight(100)
    void searchFoods(searchQuery)
  }

  function handleSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      setParsedWeight(100)
      void searchFoods(searchQuery)
    }
  }

  function handleDropzoneKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      void processInput()
    }
  }

  function getCardWeight(itemId: string | number): number {
    const value = cardWeights[String(itemId)]
    return typeof value === 'number' && Number.isFinite(value) && value > 0
      ? value
      : parsedWeight
  }

  function updateCardWeight(itemId: string | number, next: number) {
    setCardWeights((prev) => ({
      ...prev,
      [String(itemId)]: next,
    }))
  }

  async function logFoodItem(item: FoodItem) {
    if (!isSupabaseConfigured || !supabase) {
      setError(
        'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY to .env.local.',
      )
      return
    }

    const weight = getCardWeight(item.id)
    const payload = {
      name: item.name,
      weight,
      calories: scaleMacroValue(item.calories_100g, weight),
      protein: scaleMacroValue(item.protein_100g, weight),
      carbs: scaleMacroValue(item.carbs_100g, weight),
      fat: scaleMacroValue(item.fat_100g, weight),
      meal_slot: activeMealSlotName,
      created_at: localNoonISO(selectedDate),
    }

    setIsSyncingLog(true)
    setError('')

    const { data, error: insertError } = await supabase
      .from('daily_logs')
      .insert(payload)
      .select()
      .single()

    setIsSyncingLog(false)

    if (insertError || !data) {
      setError(`Failed to log item: ${insertError?.message ?? 'Unknown error'}`)
      return
    }

    const logged = mapRowToLoggedItem(data as DailyLogRow)
    setDailyLog((prev) => [logged, ...prev])
    setExpandedMeals((prev) => ({ ...prev, [activeMealSlotName]: true }))
    setActiveRecipePreview(null)
    setSearchResults([])
    setSearchQuery('')
    setRawInput('')
    setCurrentView('dashboard')
  }

  function cancelCustomFoodPreview() {
    setActiveRecipePreview(null)
  }

  function updatePreviewIngredientWeight(index: number, nextWeight: number) {
    setActiveRecipePreview((prev) => {
      if (!prev) return prev
      const ingredients = prev.ingredients.map((ing, i) =>
        i === index ? scaleIngredientToWeight(ing, nextWeight) : ing,
      )
      return {
        ...prev,
        ingredients,
        totals: sumRecipeTotals(ingredients),
      }
    })
  }

  function toggleMealExpanded(slot: MealSlotName) {
    setExpandedMeals((prev) => ({ ...prev, [slot]: !prev[slot] }))
  }

  function openAddFood(slotNumber: number) {
    const slot = Math.min(6, Math.max(1, slotNumber))
    setActiveMealSlot(slot)
    setCurrentView('add_food')
    setError('')
    setCopyPastError('')
    setShowCopyPastMeal(false)
    setPastDayMeals({})
    setCopyPastDate(shiftLocalDate(todayLocalDate(), -1))
    setActiveRecipePreview(null)
    setSearchResults([])
    setSearchQuery('')
    setRawInput('')
    setSelectedImageBase64(null)
  }

  function backToDashboard() {
    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop()
      setIsListening(false)
    }
    setCurrentView('dashboard')
    setActiveRecipePreview(null)
    setSearchResults([])
    setSearchQuery('')
    setRawInput('')
    setSelectedImageBase64(null)
    setError('')
    setCopyPastError('')
    setShowCopyPastMeal(false)
    setPastDayMeals({})
  }

  async function fetchPastMealForReview(pastDateOverride?: string) {
    if (!isSupabaseConfigured || !supabase) {
      setCopyPastError(
        'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY to .env.local.',
      )
      return
    }

    const pastDate = pastDateOverride ?? copyPastDate

    setIsFetchingPastMeal(true)
    setCopyPastError('')
    setError('')
    setPastDayMeals({})
    setActiveRecipePreview(null)

    const start = new Date(`${pastDate}T00:00:00`).toISOString()
    const end = new Date(`${pastDate}T23:59:59.999`).toISOString()
    const { data, error: fetchError } = await supabase
      .from('daily_logs')
      .select('*')
      .gte('created_at', start)
      .lte('created_at', end)
      .order('created_at', { ascending: true })

    setIsFetchingPastMeal(false)

    if (fetchError) {
      setCopyPastError(`Failed to fetch past meals: ${fetchError.message}`)
      return
    }

    const rows = (data as DailyLogRow[] | null) ?? []
    if (rows.length === 0) {
      setCopyPastError(`No logs found for ${pastDate}`)
      return
    }

    const grouped: Record<number, PastMealBrowseItem[]> = {}
    for (const row of rows) {
      const slotNum = mealSlotNumber(row.meal_slot)
      if (slotNum < 1 || slotNum > 6) continue
      if (!grouped[slotNum]) grouped[slotNum] = []

      const nested = parseLoggedIngredients(row.ingredients)
      if (nested && nested.length > 0) {
        const totalWeight = nested.reduce((sum, ing) => sum + ing.weight, 0)
        const safeTotal = totalWeight > 0 ? totalWeight : 1
        for (const ing of nested) {
          const share = ing.weight / safeTotal
          grouped[slotNum].push({
            name: ing.name,
            weight: ing.weight,
            calories: Number(row.calories) * share,
            protein: Number(row.protein) * share,
            carbs: Number(row.carbs) * share,
            fat: Number(row.fat) * share,
          })
        }
        continue
      }

      // Strip id, created_at, and meal_slot — keep only food macros for preview/logging.
      grouped[slotNum].push({
        name: row.name,
        weight: Number(row.weight),
        calories: Number(row.calories),
        protein: Number(row.protein),
        carbs: Number(row.carbs),
        fat: Number(row.fat),
      })
    }

    if (Object.keys(grouped).length === 0) {
      setCopyPastError(`No logs found for ${pastDate}`)
      return
    }

    setPastDayMeals(grouped)
    setCopyPastError('')
  }

  function shiftCopyPastDate(days: number) {
    const next = shiftLocalDate(copyPastDate, days)
    setCopyPastDate(next)
    void fetchPastMealForReview(next)
  }

  function loadPastMealSlotToPreview(slotNumber: number) {
    const items = pastDayMeals[slotNumber]
    if (!items || items.length === 0) return

    const ingredients: CustomMealIngredient[] = items.map((entry) => ({
      name: entry.name,
      weight: entry.weight,
      calories: entry.calories,
      protein: entry.protein,
      carbs: entry.carbs,
      fat: entry.fat,
      baseWeight: entry.weight > 0 ? entry.weight : 1,
      baseCalories: entry.calories,
      baseProtein: entry.protein,
      baseCarbs: entry.carbs,
      baseFat: entry.fat,
    }))

    const recipeName =
      ingredients.map((ing) => ing.name).join(', ') || `Meal ${slotNumber}`

    setActiveRecipePreview({
      recipeName,
      ingredients,
      totals: sumRecipeTotals(ingredients),
    })
    setPastDayMeals({})
    setCopyPastError('')
  }

  function loadRecentMealToPreview(meal: LoggedItem) {
    let ingredients: CustomMealIngredient[]

    if (meal.ingredients && meal.ingredients.length > 0) {
      const totalWeight = meal.ingredients.reduce(
        (sum, ing) => sum + ing.weight,
        0,
      )
      const safeTotal = totalWeight > 0 ? totalWeight : 1
      ingredients = meal.ingredients.map((ing) => {
        const share = ing.weight / safeTotal
        const calories = Number((meal.calories * share).toFixed(1))
        const protein = Number((meal.protein * share).toFixed(1))
        const carbs = Number((meal.carbs * share).toFixed(1))
        const fat = Number((meal.fat * share).toFixed(1))
        const weight = ing.weight > 0 ? ing.weight : 0.1
        return {
          name: ing.name,
          weight,
          calories,
          protein,
          carbs,
          fat,
          baseWeight: weight,
          baseCalories: calories,
          baseProtein: protein,
          baseCarbs: carbs,
          baseFat: fat,
        }
      })
    } else {
      const weight = meal.weight > 0 ? meal.weight : 0.1
      ingredients = [
        {
          name: meal.name,
          weight,
          calories: meal.calories,
          protein: meal.protein,
          carbs: meal.carbs,
          fat: meal.fat,
          baseWeight: weight,
          baseCalories: meal.calories,
          baseProtein: meal.protein,
          baseCarbs: meal.carbs,
          baseFat: meal.fat,
        },
      ]
    }

    setActiveRecipePreview({
      recipeName: meal.name,
      ingredients,
      totals: sumRecipeTotals(ingredients),
    })
    setError('')
    setSearchResults([])
  }

  async function confirmCustomFood() {
    if (!activeRecipePreview) return

    if (!isSupabaseConfigured || !supabase) {
      setError(
        'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY to .env.local.',
      )
      return
    }

    const { recipeName, totals, ingredients } = activeRecipePreview
    const ingredientsForLog: LoggedIngredient[] = ingredients.map((ing) => ({
      name: ing.name,
      weight: Number(ing.weight.toFixed(1)),
    }))
    const joinedNames = ingredientsForLog.map((ing) => ing.name).join(', ')
    // Keep AI/original recipe titles; fall back to ingredient list for copied meals.
    const displayName = recipeName.trim() || joinedNames || 'Custom meal'
    const basePayload = {
      name: displayName,
      weight: Number(totals.weight.toFixed(1)),
      calories: Number(totals.calories.toFixed(1)),
      protein: Number(totals.protein.toFixed(1)),
      carbs: Number(totals.carbs.toFixed(1)),
      fat: Number(totals.fat.toFixed(1)),
      meal_slot: activeMealSlotName,
      created_at: localNoonISO(selectedDate),
    }

    setIsSyncingLog(true)
    setError('')

    let data: DailyLogRow | null = null
    let insertError: { message: string } | null = null

    const withIngredients = await supabase
      .from('daily_logs')
      .insert({ ...basePayload, ingredients: ingredientsForLog })
      .select()
      .single()

    if (withIngredients.error) {
      const fallback = await supabase
        .from('daily_logs')
        .insert(basePayload)
        .select()
        .single()
      data = (fallback.data as DailyLogRow | null) ?? null
      insertError = fallback.error
    } else {
      data = (withIngredients.data as DailyLogRow | null) ?? null
    }

    setIsSyncingLog(false)

    if (insertError || !data) {
      setError(`Failed to log custom meal: ${insertError?.message ?? 'Unknown error'}`)
      return
    }

    const loggedMeal: LoggedItem = {
      ...mapRowToLoggedItem(data),
      name: displayName,
      ingredients: ingredientsForLog.length > 0 ? ingredientsForLog : undefined,
    }
    setDailyLog((prev) => [loggedMeal, ...prev])
    setExpandedMeals((prev) => ({ ...prev, [activeMealSlotName]: true }))
    setActiveRecipePreview(null)
    setRawInput('')
    setSearchResults([])
    setSearchQuery('')
    setCurrentView('dashboard')
  }

  async function removeLoggedItem(id: string | number) {
    if (!isSupabaseConfigured || !supabase) {
      setError(
        'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY to .env.local.',
      )
      return
    }

    setIsSyncingLog(true)
    const { error: deleteError } = await supabase
      .from('daily_logs')
      .delete()
      .eq('id', id)

    setIsSyncingLog(false)

    if (deleteError) {
      setError(`Failed to remove item: ${deleteError.message}`)
      return
    }

    setDailyLog((prev) => prev.filter((entry) => entry.id !== id))
  }

  async function clearDay() {
    if (!isSupabaseConfigured || !supabase) {
      setDailyLog([])
      return
    }

    const ids = dailyLog.map((entry) => entry.id)
    if (ids.length === 0) return

    setIsSyncingLog(true)
    const { error: deleteError } = await supabase
      .from('daily_logs')
      .delete()
      .in('id', ids)

    setIsSyncingLog(false)

    if (deleteError) {
      setError(`Failed to clear day: ${deleteError.message}`)
      return
    }

    setDailyLog([])
  }

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#000000] text-zinc-500 flex items-center justify-center p-8">
        <p className="text-sm">Checking session…</p>
      </div>
    )
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-[#000000] text-white flex items-center justify-center p-8">
        <div className="w-full max-w-sm">
          <p className="text-xs tracking-[0.2em] uppercase text-zinc-500 mb-2">
            MacroLens
          </p>
          <h1 className="text-2xl font-medium tracking-tight text-white mb-8">
            Sign in
          </h1>

          {!isSupabaseConfigured && (
            <div
              className="mb-6 rounded-lg border border-amber-800/60 bg-amber-950/40 px-4 py-3 text-sm text-amber-200"
              role="status"
            >
              Missing Supabase config. Add{' '}
              <code className="text-amber-100">SUPABASE_URL</code> and{' '}
              <code className="text-amber-100">SUPABASE_ANON_KEY</code> to{' '}
              <code className="text-amber-100">.env.local</code>, then restart
              the dev server.
            </div>
          )}

          <form onSubmit={handleSignIn} className="space-y-4">
            <input
              type="email"
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              placeholder="Email"
              autoComplete="email"
              disabled={!isSupabaseConfigured || isSigningIn}
              className="bg-zinc-900 border border-zinc-800 text-white px-4 py-3 rounded-lg w-full placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600 disabled:opacity-50"
              aria-label="Email"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password..."
              autoComplete="current-password"
              disabled={!isSupabaseConfigured || isSigningIn}
              className="bg-zinc-900 border border-zinc-800 text-white px-4 py-3 rounded-lg w-full placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600 disabled:opacity-50"
              aria-label="Password"
            />
            <button
              type="submit"
              disabled={!isSupabaseConfigured || isSigningIn}
              className="w-full bg-white text-black font-medium px-4 py-3 rounded-lg hover:bg-zinc-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSigningIn ? 'Signing in…' : 'Sign In'}
            </button>
          </form>

          {authError && (
            <p className="text-red-500 text-sm mt-4" role="alert">
              {authError}
            </p>
          )}
        </div>
      </div>
    )
  }

  return (
    <>
      {currentView === 'dashboard' && (
        <div className="hidden xl:flex flex-col fixed left-8 top-32 max-w-xs p-6 bg-zinc-900/30 rounded-xl border border-zinc-800/50 z-20">
          <p className="text-lg font-semibold text-zinc-200 mb-3">
            Jesus loves you.
          </p>
          {isFetchingVerse ? (
            <div className="space-y-2" aria-hidden>
              <div className="h-3 w-full rounded bg-zinc-800/80 animate-pulse" />
              <div className="h-3 w-5/6 rounded bg-zinc-800/60 animate-pulse" />
              <div className="h-3 w-2/3 rounded bg-zinc-800/50 animate-pulse" />
              <div className="h-3 w-20 rounded bg-zinc-800/40 animate-pulse mt-2" />
            </div>
          ) : (
            <>
              <p className="text-sm text-zinc-400 italic leading-relaxed">
                “{verseText}”
              </p>
              {verseReference ? (
                <p className="text-xs font-medium text-blue-400 mt-2">
                  {verseReference}
                </p>
              ) : null}
            </>
          )}
        </div>
      )}

      <div
        className={`bg-black text-white h-screen overflow-y-auto p-8 max-w-2xl mx-auto ${
          currentView === 'add_food' ? 'pb-64' : 'pb-8'
        }`}
      >
      {showEditTargets && (
        <TargetSettingsModal
          draft={targetDraft}
          isSaving={isSavingTargets}
          error={targetsError}
          onChange={setTargetDraft}
          onClose={() => {
            setShowEditTargets(false)
            setTargetsError('')
          }}
          onSave={() => void saveDailyTargets()}
        />
      )}

      <header className="mb-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 min-w-0">
          <p className="text-xs tracking-[0.2em] uppercase text-zinc-500">
            MacroLens
          </p>
          <span className="text-[10px] tracking-widest text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded-full uppercase shrink-0">
            Beta
          </span>
        </div>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          className="text-xs text-zinc-500 hover:text-white transition-colors"
        >
          Sign Out
        </button>
      </header>

      {!isSupabaseConfigured && (
        <div
          className="mb-6 rounded-lg border border-amber-800/60 bg-amber-950/40 px-4 py-3 text-sm text-amber-200"
          role="status"
        >
          Missing Supabase config. Add{' '}
          <code className="text-amber-100">SUPABASE_URL</code> and{' '}
          <code className="text-amber-100">SUPABASE_ANON_KEY</code> to{' '}
          <code className="text-amber-100">.env.local</code>, then restart the
          dev server.
        </div>
      )}

      {currentView === 'dashboard' ? (
        <section className="sticky top-0 z-10 bg-black pt-1 pb-2">
          <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-4">
            <div className="mb-4 flex justify-center">
              <div
                className="inline-flex rounded-full border border-zinc-800 bg-zinc-950 p-0.5"
                role="tablist"
                aria-label="Dashboard mode"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={dashboardMode === 'daily'}
                  onClick={() => setDashboardMode('daily')}
                  className={`rounded-full px-4 py-1.5 text-xs font-medium transition-colors ${
                    dashboardMode === 'daily'
                      ? 'bg-zinc-800 text-white'
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  Daily
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={dashboardMode === 'weekly'}
                  onClick={() => setDashboardMode('weekly')}
                  className={`rounded-full px-4 py-1.5 text-xs font-medium transition-colors ${
                    dashboardMode === 'weekly'
                      ? 'bg-zinc-800 text-white'
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  Weekly
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedDate((d) => shiftLocalDate(d, -1))
                    }
                    className="h-8 w-8 rounded-md border border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white hover:border-zinc-600 transition-colors"
                    aria-label="Previous day"
                  >
                    ‹
                  </button>
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => {
                      if (e.target.value) setSelectedDate(e.target.value)
                    }}
                    className="bg-zinc-950 border border-zinc-800 text-white text-xs px-2 py-1.5 rounded-md focus:outline-none focus:border-zinc-600 [color-scheme:dark]"
                    aria-label="Selected date"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedDate((d) => shiftLocalDate(d, 1))
                    }
                    className="h-8 w-8 rounded-md border border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white hover:border-zinc-600 transition-colors"
                    aria-label="Next day"
                  >
                    ›
                  </button>
                  {selectedDate !== todayLocalDate() && (
                    <button
                      type="button"
                      onClick={() => setSelectedDate(todayLocalDate())}
                      className="text-xs text-zinc-500 hover:text-white transition-colors ml-1"
                    >
                      Jump to today
                    </button>
                  )}
                  <span className="text-xs text-zinc-500 ml-1 tabular-nums">
                    {dashboardMode === 'weekly'
                      ? `${shiftLocalDate(selectedDate, -6)} → ${selectedDate}`
                      : getRelativeDateText(selectedDate)}
                    {isSyncingLog || isFetchingWeekly ? ' · syncing…' : ''}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={openTargetSettings}
                  className="text-xs text-zinc-500 hover:text-white transition-colors"
                >
                  Edit Targets
                </button>
                {dashboardMode === 'daily' && (
                  <button
                    type="button"
                    onClick={() => void clearDay()}
                    disabled={dailyLog.length === 0 || isSyncingLog}
                    className="text-xs text-zinc-500 hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Clear Day
                  </button>
                )}
              </div>
            </div>

            {dashboardMode === 'weekly' && (
              <p className="text-[11px] uppercase tracking-wider text-zinc-600 mb-3">
                7-Day Averages
              </p>
            )}

            <div className="space-y-3">
              <MacroProgressRow
                label="Calories"
                actual={progressTotals.calories}
                target={dailyTargets.calories}
                unit=""
                barClass="bg-zinc-200"
                labelClass="text-zinc-400"
              />
              <MacroProgressRow
                label="Protein"
                actual={progressTotals.protein}
                target={dailyTargets.protein}
                unit="g"
                barClass="bg-blue-400"
                labelClass="text-blue-400"
              />
              <MacroProgressRow
                label="Carbs"
                actual={progressTotals.carbs}
                target={dailyTargets.carbs}
                unit="g"
                barClass="bg-green-400"
                labelClass="text-green-400"
              />
              <MacroProgressRow
                label="Fat"
                actual={progressTotals.fat}
                target={dailyTargets.fat}
                unit="g"
                barClass="bg-yellow-400"
                labelClass="text-yellow-400"
              />
            </div>
          </div>

          {dashboardMode === 'daily' ? (
          <div className="mt-4">
            {MEAL_SLOT_NAMES.map((slot, index) => {
              const items = logsByMealSlot[slot]
              const totals = sumLoggedTotals(items)
              const expanded = expandedMeals[slot]
              const hasItems = items.length > 0
              const slotNumber = index + 1
              return (
                <div key={slot} className="border-b border-zinc-800/50">
                  <div className="flex items-center gap-2 py-3">
                    <button
                      type="button"
                      onClick={() => toggleMealExpanded(slot)}
                      className="flex-1 flex items-center justify-between gap-3 text-left hover:bg-zinc-900/40 transition-colors rounded-md px-1 -mx-1"
                      aria-expanded={expanded}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="text-zinc-500 text-xs w-3">
                          {expanded ? '▾' : '▸'}
                        </span>
                        <span className="text-sm font-medium text-zinc-200">
                          {slot}
                        </span>
                        <span className="text-[11px] text-zinc-600">
                          {items.length} item{items.length === 1 ? '' : 's'}
                        </span>
                      </span>
                      <span
                        className={`shrink-0 text-[11px] tabular-nums ${
                          hasItems ? 'text-zinc-500' : 'text-zinc-600'
                        }`}
                      >
                        {totals.calories.toFixed(0)} kcal ·{' '}
                        <span className={hasItems ? 'text-blue-400' : undefined}>
                          P {totals.protein.toFixed(0)}
                        </span>{' '}
                        <span className={hasItems ? 'text-green-400' : undefined}>
                          C {totals.carbs.toFixed(0)}
                        </span>{' '}
                        <span className={hasItems ? 'text-yellow-400' : undefined}>
                          F {totals.fat.toFixed(0)}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openAddFood(slotNumber)}
                      className="shrink-0 h-7 w-7 rounded-md border border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-500 transition-colors text-sm leading-none"
                      aria-label={`Add food to ${slot}`}
                    >
                      +
                    </button>
                  </div>

                  {expanded && (
                    <div className="pb-3 space-y-2">
                      {items.length === 0 ? (
                        <p className="text-xs text-zinc-600 py-1 pl-5">
                          No foods logged.
                        </p>
                      ) : (
                        items.map((entry) => (
                          <div
                            key={entry.id}
                            className="bg-zinc-900/60 border border-zinc-800/60 rounded-lg px-3 py-2 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <p className="text-sm text-white truncate">
                                {entry.name}
                              </p>
                              {entry.ingredients &&
                                entry.ingredients.length > 0 && (
                                  <p className="text-zinc-500 text-xs truncate mt-0.5">
                                    {formatIngredientSubtitle(entry.ingredients)}
                                  </p>
                                )}
                              <p className="text-xs text-zinc-500">
                                {entry.weight}g · {entry.calories.toFixed(1)} kcal
                                ·{' '}
                                <span className="text-blue-400">
                                  P {entry.protein.toFixed(1)}
                                </span>{' '}
                                <span className="text-green-400">
                                  C {entry.carbs.toFixed(1)}
                                </span>{' '}
                                <span className="text-yellow-400">
                                  F {entry.fat.toFixed(1)}
                                </span>
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void removeLoggedItem(entry.id)}
                              disabled={isSyncingLog}
                              className="shrink-0 text-xs text-zinc-500 hover:text-red-400 transition-colors disabled:opacity-40"
                            >
                              Remove
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          ) : (
            <div className="mt-4 border border-zinc-800 rounded-lg bg-zinc-900/60 p-4">
              <p className="text-[11px] uppercase tracking-wider text-zinc-600 mb-4">
                Daily calories · last 7 days
              </p>
              {isFetchingWeekly && weeklyDaySummaries.length === 0 ? (
                <p className="text-xs text-zinc-500">Loading weekly trend…</p>
              ) : (
                <div className="flex items-end gap-2 h-36">
                  {weeklyDaySummaries.map((day) => {
                    const heightPct = Math.max(
                      (day.calories / weeklyCalorieMax) * 100,
                      day.calories > 0 ? 4 : 0,
                    )
                    const overTarget = day.calories > dailyTargets.calories
                    const weekday = parseLocalDate(day.date).toLocaleDateString(
                      undefined,
                      { weekday: 'short' },
                    )
                    const dayNum = day.date.slice(8)
                    return (
                      <div
                        key={day.date}
                        className="flex-1 flex flex-col items-center gap-1.5 min-w-0"
                      >
                        <span className="text-[10px] text-zinc-500 tabular-nums">
                          {day.calories > 0 ? day.calories.toFixed(0) : '—'}
                        </span>
                        <div className="w-full h-24 flex items-end justify-center">
                          <div
                            className={`w-full max-w-[28px] rounded-t-sm transition-all ${
                              day.calories === 0
                                ? 'bg-zinc-800'
                                : overTarget
                                  ? 'bg-red-400/80'
                                  : 'bg-zinc-300'
                            }`}
                            style={{ height: `${heightPct}%` }}
                            title={`${day.date}: ${day.calories.toFixed(0)} kcal`}
                          />
                        </div>
                        <span className="text-[10px] text-zinc-400 truncate w-full text-center">
                          {weekday}
                        </span>
                        <span className="text-[10px] text-zinc-600 tabular-nums">
                          {dayNum}
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}
              <p className="mt-4 text-[11px] text-zinc-600">
                Bars above target tint red · empty days show as a dash
              </p>
            </div>
          )}
        </section>
      ) : (
        <>
          <div className="mb-6 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={backToDashboard}
              className="text-xs text-zinc-500 hover:text-white transition-colors"
            >
              ← Back
            </button>
            <p className="text-sm text-zinc-300">
              Adding to Meal {activeMealSlot}
            </p>
            <span className="w-12" aria-hidden />
          </div>

          <form onSubmit={handleSearchSubmit} className="mb-4">
            <div className="relative">
              <Search
                size={16}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
                aria-hidden
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Search foods…"
                disabled={isLoading || isProcessingLLM}
                className="bg-zinc-900/80 border border-zinc-800 text-white pl-10 pr-4 py-2.5 rounded-lg w-full text-sm placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600 disabled:opacity-50"
                aria-label="Search foods"
              />
            </div>
          </form>

          <div className="mb-6">
            {!showCopyPastMeal ? (
              <button
                type="button"
                onClick={() => {
                  setShowCopyPastMeal(true)
                  setCopyPastError('')
                  setPastDayMeals({})
                  setCopyPastDate(shiftLocalDate(todayLocalDate(), -1))
                }}
                className="w-full border border-zinc-800 bg-zinc-900/60 text-zinc-300 text-sm px-4 py-2.5 rounded-lg hover:border-zinc-600 hover:text-white transition-colors"
              >
                Copy from Past Meal
              </button>
            ) : (
              <div className="border border-zinc-800 rounded-lg bg-zinc-900/60 p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-zinc-400">
                    Browse meals from a past day
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCopyPastMeal(false)
                      setCopyPastError('')
                      setPastDayMeals({})
                    }}
                    className="text-xs text-zinc-500 hover:text-white transition-colors"
                  >
                    Close
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => shiftCopyPastDate(-1)}
                    disabled={isFetchingPastMeal || isSyncingLog}
                    className="h-8 w-8 shrink-0 rounded-md border border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white hover:border-zinc-600 transition-colors disabled:opacity-50"
                    aria-label="Previous past day"
                  >
                    ‹
                  </button>
                  <input
                    type="date"
                    value={copyPastDate}
                    onChange={(e) => {
                      if (e.target.value) {
                        setCopyPastDate(e.target.value)
                        void fetchPastMealForReview(e.target.value)
                      }
                    }}
                    className="flex-1 bg-zinc-950 border border-zinc-800 text-white text-xs px-2 py-2 rounded-md focus:outline-none focus:border-zinc-600 [color-scheme:dark]"
                    aria-label="Past meal date"
                  />
                  <button
                    type="button"
                    onClick={() => shiftCopyPastDate(1)}
                    disabled={isFetchingPastMeal || isSyncingLog}
                    className="h-8 w-8 shrink-0 rounded-md border border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white hover:border-zinc-600 transition-colors disabled:opacity-50"
                    aria-label="Next past day"
                  >
                    ›
                  </button>
                  <button
                    type="button"
                    onClick={() => void fetchPastMealForReview()}
                    disabled={isFetchingPastMeal || isSyncingLog}
                    className="shrink-0 bg-white text-black text-xs font-medium px-3 py-2 rounded-md hover:bg-zinc-200 transition-colors disabled:opacity-50"
                  >
                    {isFetchingPastMeal ? 'Fetching…' : 'Fetch & Review'}
                  </button>
                </div>
                {copyPastError && (
                  <p className="text-xs text-zinc-500" role="status">
                    {copyPastError}
                  </p>
                )}
                {Object.keys(pastDayMeals).length > 0 && !activeRecipePreview && (
                  <div className="space-y-2 pt-1">
                    <p className="text-[11px] uppercase tracking-wider text-zinc-600">
                      Select a meal to copy
                    </p>
                    {[1, 2, 3, 4, 5, 6]
                      .filter((slotNum) => (pastDayMeals[slotNum]?.length ?? 0) > 0)
                      .map((slotNum) => {
                        const items = pastDayMeals[slotNum]
                        const totals = items.reduce(
                          (acc, item) => ({
                            calories: acc.calories + item.calories,
                            protein: acc.protein + item.protein,
                            carbs: acc.carbs + item.carbs,
                            fat: acc.fat + item.fat,
                          }),
                          { calories: 0, protein: 0, carbs: 0, fat: 0 },
                        )
                        const preview = items.map((item) => item.name).join(', ')
                        return (
                          <button
                            key={slotNum}
                            type="button"
                            onClick={() => loadPastMealSlotToPreview(slotNum)}
                            className="w-full text-left border border-zinc-800 bg-zinc-950 rounded-lg px-3 py-2.5 hover:bg-zinc-800 transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="text-sm font-medium text-zinc-200">
                                Meal {slotNum}
                              </span>
                              <span className="text-[11px] text-zinc-500 tabular-nums">
                                {totals.calories.toFixed(0)} kcal ·{' '}
                                <span className="text-blue-400">
                                  P {totals.protein.toFixed(0)}
                                </span>{' '}
                                <span className="text-green-400">
                                  C {totals.carbs.toFixed(0)}
                                </span>{' '}
                                <span className="text-yellow-400">
                                  F {totals.fat.toFixed(0)}
                                </span>
                              </span>
                            </div>
                            <p className="text-xs text-zinc-500 truncate">
                              {preview}
                            </p>
                          </button>
                        )
                      })}
                  </div>
                )}
              </div>
            )}
          </div>

          {error && (
            <p className="text-red-500 text-sm mb-4" role="alert">
              {error}
            </p>
          )}

          {(isLoading || isProcessingLLM) && (
            <p className="text-zinc-500 text-sm mb-4">
              {isProcessingLLM ? 'Calculating recipe…' : 'Loading results…'}
            </p>
          )}

          {!isLoading &&
            !isProcessingLLM &&
            searchResults.length === 0 &&
            !error &&
            !activeRecipePreview && (
              <p className="text-zinc-600 text-sm">
                Search a food or describe a meal below.
              </p>
            )}

          <div>
            {searchResults.map((item) => {
              const weight = getCardWeight(item.id)
              return (
                <article
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => void logFoodItem(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      void logFoodItem(item)
                    }
                  }}
                  className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 mb-3 cursor-pointer hover:border-zinc-500 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <h2 className="text-base font-medium text-white leading-snug">
                      {item.name}
                    </h2>
                    {item.brand && (
                      <span className="shrink-0 text-xs text-zinc-500">
                        {item.brand}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 mb-3">
                    <input
                      type="number"
                      min={1}
                      step="any"
                      value={weight}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        const next = Number(e.target.value)
                        updateCardWeight(
                          item.id,
                          Number.isFinite(next) && next > 0 ? next : 1,
                        )
                      }}
                      className="bg-zinc-800 border border-zinc-700 text-white text-xs px-2 py-1 rounded w-20 text-center focus:outline-none focus:border-zinc-500"
                      aria-label={`Weight in grams for ${item.name}`}
                    />
                    <span className="text-[11px] uppercase tracking-wider text-zinc-600">
                      g · click card to log
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-2 text-sm">
                    <div>
                      <p className="text-zinc-500 text-xs mb-0.5">Calories</p>
                      <p className="text-white font-medium tabular-nums">
                        {scaleMacro(item.calories_100g, weight)}
                      </p>
                    </div>
                    <div>
                      <p className="text-blue-400 text-xs mb-0.5">Protein</p>
                      <p className="text-blue-400 font-medium tabular-nums">
                        {scaleMacro(item.protein_100g, weight)}g
                      </p>
                    </div>
                    <div>
                      <p className="text-green-400 text-xs mb-0.5">Carbs</p>
                      <p className="text-green-400 font-medium tabular-nums">
                        {scaleMacro(item.carbs_100g, weight)}g
                      </p>
                    </div>
                    <div>
                      <p className="text-yellow-400 text-xs mb-0.5">Fat</p>
                      <p className="text-yellow-400 font-medium tabular-nums">
                        {scaleMacro(item.fat_100g, weight)}g
                      </p>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>

          <div className="fixed bottom-0 left-1/2 w-full max-w-2xl -translate-x-1/2 bg-black border-t border-zinc-800 p-4 space-y-3">
            {activeRecipePreview && (
              <div className="border border-zinc-800 rounded-lg p-4 bg-zinc-950 max-h-72 overflow-y-auto">
                <p className="text-[11px] uppercase tracking-wider text-zinc-600 mb-2">
                  Preview · edit weights · confirm to log · Meal {activeMealSlot}
                </p>
                <h3 className="text-base font-medium text-white mb-3">
                  {activeRecipePreview.recipeName}
                </h3>

                <div className="space-y-2 mb-4">
                  {activeRecipePreview.ingredients.map((ing, index) => (
                    <div
                      key={`${ing.name}-${index}`}
                      className="border border-zinc-800 rounded-lg px-3 py-2 bg-zinc-900"
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <p className="text-sm text-white leading-snug min-w-0 truncate">
                          {ing.name}
                        </p>
                        <div className="flex items-center gap-1 shrink-0">
                          <input
                            type="number"
                            min={0.1}
                            step="any"
                            value={ing.weight}
                            onChange={(e) =>
                              updatePreviewIngredientWeight(
                                index,
                                Number(e.target.value),
                              )
                            }
                            className="bg-zinc-800 border border-zinc-700 text-white text-xs px-2 py-1 rounded w-20 text-center focus:outline-none focus:border-zinc-500"
                            aria-label={`Weight in grams for ${ing.name}`}
                          />
                          <span className="text-xs text-zinc-500">g</span>
                        </div>
                      </div>
                      <div className="grid grid-cols-4 gap-2 text-xs">
                        <div>
                          <p className="text-zinc-600 mb-0.5">Cal</p>
                          <p className="text-white tabular-nums">
                            {ing.calories.toFixed(1)}
                          </p>
                        </div>
                        <div>
                          <p className="text-blue-400/70 mb-0.5">P</p>
                          <p className="text-blue-400 tabular-nums">
                            {ing.protein.toFixed(1)}g
                          </p>
                        </div>
                        <div>
                          <p className="text-green-400/70 mb-0.5">C</p>
                          <p className="text-green-400 tabular-nums">
                            {ing.carbs.toFixed(1)}g
                          </p>
                        </div>
                        <div>
                          <p className="text-yellow-400/70 mb-0.5">F</p>
                          <p className="text-yellow-400 tabular-nums">
                            {ing.fat.toFixed(1)}g
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="border border-zinc-700 rounded-lg p-3 mb-4 bg-black">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-400 mb-2">
                    Total Macros · {activeRecipePreview.totals.weight.toFixed(0)}g
                  </p>
                  <div className="grid grid-cols-4 gap-2 text-sm">
                    <div>
                      <p className="text-zinc-500 text-xs mb-0.5">Calories</p>
                      <p className="text-white font-medium tabular-nums">
                        {activeRecipePreview.totals.calories.toFixed(1)}
                      </p>
                    </div>
                    <div>
                      <p className="text-blue-400 text-xs mb-0.5">Protein</p>
                      <p className="text-blue-400 font-medium tabular-nums">
                        {activeRecipePreview.totals.protein.toFixed(1)}g
                      </p>
                    </div>
                    <div>
                      <p className="text-green-400 text-xs mb-0.5">Carbs</p>
                      <p className="text-green-400 font-medium tabular-nums">
                        {activeRecipePreview.totals.carbs.toFixed(1)}g
                      </p>
                    </div>
                    <div>
                      <p className="text-yellow-400 text-xs mb-0.5">Fat</p>
                      <p className="text-yellow-400 font-medium tabular-nums">
                        {activeRecipePreview.totals.fat.toFixed(1)}g
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={cancelCustomFoodPreview}
                    disabled={isSyncingLog}
                    className="flex-1 border border-zinc-700 text-zinc-300 px-4 py-2 rounded-lg text-sm hover:border-zinc-500 hover:text-white transition-colors disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void confirmCustomFood()}
                    disabled={isSyncingLog}
                    className="flex-1 bg-white text-black font-medium px-4 py-2 rounded-lg text-sm hover:bg-zinc-200 transition-colors disabled:opacity-50"
                  >
                    {isSyncingLog ? 'Logging…' : 'Confirm & Log'}
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="relative flex items-center gap-2">
                <input
                  type="text"
                  value={rawInput}
                  onChange={(e) => setRawInput(e.target.value)}
                  onKeyDown={handleDropzoneKeyDown}
                  placeholder="Type context, dictate, and/or attach a photo…"
                  disabled={isProcessingLLM || isReadingImage || isSyncingLog}
                  className="bg-zinc-900 text-white w-full rounded-lg px-4 py-3 pr-20 placeholder:text-zinc-600 border border-zinc-800 focus:outline-none focus:border-zinc-600 disabled:opacity-50"
                  aria-label="Type or dictate meal"
                />
                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={handleImageSelected}
                    aria-hidden
                  />
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    disabled={isProcessingLLM || isReadingImage || isSyncingLog}
                    className={`p-1 rounded-md transition-colors disabled:opacity-50 ${
                      selectedImageBase64
                        ? 'text-blue-400 hover:text-blue-300'
                        : 'text-zinc-500 hover:text-white'
                    }`}
                    aria-label="Photograph or upload meal"
                  >
                    {isReadingImage ? (
                      <Loader2 size={18} className="animate-spin text-zinc-300" />
                    ) : (
                      <Camera size={18} />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={toggleListening}
                    disabled={isProcessingLLM || isReadingImage || isSyncingLog}
                    className={`p-1 rounded-md transition-colors disabled:opacity-50 ${
                      isListening
                        ? 'text-red-500 animate-pulse'
                        : 'text-zinc-500 hover:text-white'
                    }`}
                    aria-label={isListening ? 'Stop listening' : 'Start dictation'}
                    aria-pressed={isListening}
                  >
                    <Mic size={18} />
                  </button>
                </div>
              </div>

              {selectedImageBase64 && (
                <div className="flex items-center gap-3">
                  <div className="relative shrink-0">
                    <img
                      src={selectedImageBase64}
                      alt="Selected meal"
                      className="h-14 w-14 rounded-lg object-cover border border-zinc-800"
                    />
                    <button
                      type="button"
                      onClick={clearSelectedImage}
                      disabled={isProcessingLLM || isSyncingLog}
                      className="absolute -right-1.5 -top-1.5 h-5 w-5 rounded-full bg-zinc-800 border border-zinc-700 text-[10px] text-zinc-300 hover:text-white hover:border-zinc-500 leading-none disabled:opacity-50"
                      aria-label="Remove selected image"
                    >
                      ×
                    </button>
                  </div>
                  <p className="text-[11px] text-zinc-500">
                    Photo attached — add text context for weights, then press Enter.
                  </p>
                </div>
              )}

              {isProcessingLLM && (
                <p className="text-zinc-500 text-xs">
                  {selectedImageBase64 && rawInput.trim()
                    ? 'Analyzing photo with your context…'
                    : selectedImageBase64
                      ? 'Analyzing meal photo with GPT…'
                      : 'Calculating recipe with GPT…'}
                </p>
              )}

              {(recentMeals.length > 0 || isFetchingRecentMeals) && (
                <div className="pt-1">
                  <p className="text-xs text-zinc-500 uppercase tracking-widest mb-2">
                    Recent History
                  </p>
                  {isFetchingRecentMeals && recentMeals.length === 0 ? (
                    <p className="text-[11px] text-zinc-600">Loading recent meals…</p>
                  ) : (
                    <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
                      {recentMeals.map((meal) => (
                        <button
                          key={String(meal.id)}
                          type="button"
                          onClick={() => loadRecentMealToPreview(meal)}
                          disabled={isProcessingLLM || isSyncingLog}
                          className="shrink-0 max-w-[220px] text-left bg-zinc-900 border border-zinc-800 rounded-lg p-3 hover:border-zinc-600 hover:bg-zinc-800/80 transition-colors disabled:opacity-50"
                        >
                          <p className="text-sm text-zinc-200 truncate mb-1">
                            {meal.name}
                          </p>
                          <p className="text-[11px] text-zinc-500 tabular-nums">
                            {meal.calories.toFixed(0)} kcal ·{' '}
                            <span className="text-blue-400">
                              P {meal.protein.toFixed(0)}
                            </span>{' '}
                            <span className="text-green-400">
                              C {meal.carbs.toFixed(0)}
                            </span>{' '}
                            <span className="text-yellow-400">
                              F {meal.fat.toFixed(0)}
                            </span>
                          </p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
    </>
  )
}

export default App
