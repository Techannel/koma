import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  BookOpen,
  Filter,
  ImageDown,
  Languages,
  Play,
  Search,
  Sparkles,
  Tag,
  X,
} from 'lucide-react'
import { api, coverUrl } from '../api'
import type { Series, TagItem } from '../types'

const RATINGS = [
  { id: '', label: 'All Ratings' },
  { id: 'general', label: 'General' },
  { id: 'sensitive', label: 'Sensitive' },
  { id: 'questionable', label: 'Questionable' },
  { id: 'explicit', label: 'Explicit' },
]

const RATING_BADGE: Record<string, string> = {
  general: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25',
  sensitive: 'bg-amber-500/15 text-amber-300 border-amber-500/25',
  questionable: 'bg-orange-500/15 text-orange-300 border-orange-500/25',
  explicit: 'bg-hanko-500/20 text-hanko-400 border-hanko-500/35',
}

export function LibraryPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [series, setSeries] = useState<Series[]>([])
  const [continueList, setContinueList] = useState<Series[]>([])
  const [allTags, setAllTags] = useState<TagItem[]>([])
  const [loading, setLoading] = useState(true)

  const [q, setQ] = useState(searchParams.get('q') || '')
  const [sort, setSort] = useState(searchParams.get('sort') || 'title')
  const [rating, setRating] = useState(searchParams.get('rating') || '')
  const [incTags, setIncTags] = useState<string[]>(
    (searchParams.get('tags') || '').split(',').filter(Boolean)
  )
  const [excTags, setExcTags] = useState<string[]>(
    (searchParams.get('exclude') || '').split(',').filter(Boolean)
  )
  const [showTags, setShowTags] = useState(false)
  const [tagFilter, setTagFilter] = useState('')
  const [taggingAll, setTaggingAll] = useState(false)
  const [fetchingAllCovers, setFetchingAllCovers] = useState(false)

  useEffect(() => {
    const sp = new URLSearchParams()
    if (q) sp.set('q', q)
    if (sort !== 'title') sp.set('sort', sort)
    if (rating) sp.set('rating', rating)
    if (incTags.length) sp.set('tags', incTags.join(','))
    if (excTags.length) sp.set('exclude', excTags.join(','))
    setSearchParams(sp, { replace: true })
  }, [q, sort, rating, incTags, excTags, setSearchParams])

  useEffect(() => {
    let alive = true
    setLoading(true)
    Promise.all([
      api.listSeries({ q, sort, rating, tags: incTags, exclude_tags: excTags }),
      api.listSeries({ sort: 'recent', only_continue: true }),
      api.listTags('', 150),
    ])
      .then(([res, cont, tagsRes]) => {
        if (!alive) return
        setSeries(res.items)
        setContinueList(cont.items.slice(0, 10))
        setAllTags(tagsRes.tags)
      })
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [q, sort, rating, incTags, excTags])

  const filteredTags = useMemo(() => {
    const f = tagFilter.trim().toLowerCase()
    if (!f) return allTags.slice(0, 60)
    return allTags.filter((t) => t.name.toLowerCase().includes(f)).slice(0, 60)
  }, [allTags, tagFilter])

  const toggleInclude = (name: string) => {
    setExcTags((prev) => prev.filter((x) => x !== name))
    setIncTags((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]))
  }

  const toggleExclude = (name: string) => {
    setIncTags((prev) => prev.filter((x) => x !== name))
    setExcTags((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]))
  }

  const onTagAll = async () => {
    setTaggingAll(true)
    try {
      await api.tagAll(true)
    } finally {
      setTimeout(() => setTaggingAll(false), 900)
    }
  }

  const onFetchAllCovers = async () => {
    setFetchingAllCovers(true)
    try {
      await api.fetchAllCovers()
    } finally {
      setTimeout(() => setFetchingAllCovers(false), 1200)
    }
  }

  const untaggedCount = useMemo(() => series.filter((s) => !s.tagged_at).length, [series])

  return (
    <main className="mx-auto max-w-[1680px] px-4 pb-20 pt-6 sm:px-6">
      {/* Continue Reading Cinema Shelf */}
      {continueList.length > 0 && !q && !incTags.length && !excTags.length && !rating ? (
        <section className="mb-10">
          <div className="mb-3.5 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-[0.16em] text-paper-400">
              <Play className="h-3.5 w-3.5 fill-hanko-500 text-hanko-500" />
              Continue Reading
            </h2>
          </div>
          <div className="no-scrollbar flex gap-4 overflow-x-auto pb-2">
            {continueList.map((s) => {
              const pct = s.total_pages ? Math.min(100, Math.round(((s.read_pages || 0) / s.total_pages) * 100)) : 0
              return (
                <Link
                  key={s.id}
                  to={`/series/${s.id}`}
                  className="group relative flex w-[270px] shrink-0 overflow-hidden rounded-2xl border border-white/[0.08] bg-ink-850 p-3 transition hover:border-hanko-500/40 hover:bg-ink-800"
                >
                  <img
                    src={coverUrl(s.id, s.updated_at)}
                    alt={s.title}
                    loading="lazy"
                    className="h-24 w-16 shrink-0 rounded-lg object-cover shadow-md transition duration-300 group-hover:scale-105"
                  />
                  <div className="ml-3 flex min-w-0 flex-1 flex-col justify-between py-0.5">
                    <div>
                      <div className="line-clamp-2 text-sm font-semibold leading-snug text-paper-100 group-hover:text-white">
                        {s.title}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-paper-400">
                        {s.completed_chapters || 0}/{s.chapter_count} ch · {pct}%
                      </div>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-hanko-600 to-hanko-400"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </div>
                </Link>
              )
            })}
          </div>
        </section>
      ) : null}

      {/* Search, Sort & Filter Toolbar */}
      <section className="mb-6 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-paper-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search titles, authors, or ONNX tags..."
              className="w-full rounded-xl border border-white/[0.09] bg-ink-850 py-2.5 pl-10 pr-9 text-sm text-paper-100 placeholder:text-paper-600 focus:border-hanko-500/60 focus:outline-none focus:ring-2 focus:ring-hanko-500/15"
            />
            {q ? (
              <button
                onClick={() => setQ('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-paper-400 hover:text-paper-100"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="rounded-xl border border-white/[0.09] bg-ink-850 px-3.5 py-2.5 text-sm text-paper-200 focus:border-hanko-500/60 focus:outline-none"
          >
            <option value="title">Sort: A → Z</option>
            <option value="recent">Sort: Recently Read</option>
            <option value="added">Sort: Recently Added</option>
            <option value="chapters">Sort: Most Chapters</option>
          </select>

          <select
            value={rating}
            onChange={(e) => setRating(e.target.value)}
            className="rounded-xl border border-white/[0.09] bg-ink-850 px-3.5 py-2.5 text-sm text-paper-200 focus:border-hanko-500/60 focus:outline-none"
          >
            {RATINGS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>

          <button
            onClick={() => setShowTags((v) => !v)}
            className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-medium transition ${
              showTags || incTags.length || excTags.length
                ? 'border-hanko-500/50 bg-hanko-500/15 text-hanko-400'
                : 'border-white/[0.09] bg-ink-850 text-paper-200 hover:border-white/20'
            }`}
          >
            <Filter className="h-4 w-4" />
            <span>Tags</span>
            {incTags.length + excTags.length > 0 ? (
              <span className="rounded-full bg-hanko-500 px-1.5 py-0.2 font-mono text-[10px] text-white">
                {incTags.length + excTags.length}
              </span>
            ) : null}
          </button>

          {untaggedCount > 0 ? (
            <button
              onClick={onTagAll}
              disabled={taggingAll}
              className="flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3.5 py-2.5 text-sm font-medium text-amber-300 transition hover:bg-amber-400/20 disabled:opacity-60"
            >
              <Sparkles className={`h-4 w-4 ${taggingAll ? 'animate-spin' : ''}`} />
              <span>{taggingAll ? 'Queued!' : `Auto-Tag ${untaggedCount}`}</span>
            </button>
          ) : null}

          {series.length > 0 ? (
            <button
              onClick={onFetchAllCovers}
              disabled={fetchingAllCovers}
              title="Auto-fetch official series & volume covers in the background"
              className="flex items-center gap-2 rounded-xl border border-white/[0.09] bg-ink-850 px-3.5 py-2.5 text-sm font-medium text-paper-200 transition hover:border-hanko-500/40 hover:text-white disabled:opacity-60"
            >
              <ImageDown className={`h-4 w-4 text-hanko-400 ${fetchingAllCovers ? 'animate-pulse' : ''}`} />
              <span>{fetchingAllCovers ? 'Queued!' : 'Fetch Covers'}</span>
            </button>
          ) : null}
        </div>

        {/* Active Tag Chips */}
        {(incTags.length > 0 || excTags.length > 0) && (
          <div className="flex flex-wrap items-center gap-2">
            {incTags.map((t) => (
              <button
                key={`inc-${t}`}
                onClick={() => toggleInclude(t)}
                className="flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25"
              >
                <span>+{t}</span>
                <X className="h-3 w-3" />
              </button>
            ))}
            {excTags.map((t) => (
              <button
                key={`exc-${t}`}
                onClick={() => toggleExclude(t)}
                className="flex items-center gap-1.5 rounded-full border border-hanko-500/40 bg-hanko-500/15 px-3 py-1 text-xs font-medium text-hanko-400 hover:bg-hanko-500/25"
              >
                <span>−{t}</span>
                <X className="h-3 w-3" />
              </button>
            ))}
            <button
              onClick={() => {
                setIncTags([])
                setExcTags([])
              }}
              className="text-xs text-paper-400 underline-offset-2 hover:text-paper-100 hover:underline"
            >
              Clear all
            </button>
          </div>
        )}

        {/* Expandable ONNX Tag Cloud */}
        {showTags && (
          <div className="rounded-2xl border border-white/[0.08] bg-ink-900/90 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-paper-400">
                <Tag className="h-3.5 w-3.5 text-hanko-400" />
                <span>
                  Click to <strong className="text-emerald-300">include</strong> · Right-click to{' '}
                  <strong className="text-hanko-400">exclude</strong>
                </span>
              </div>
              <input
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                placeholder="Filter tags..."
                className="rounded-lg border border-white/10 bg-ink-950 px-3 py-1 text-xs text-paper-100 placeholder:text-paper-600 focus:border-hanko-500/50 focus:outline-none"
              />
            </div>
            {filteredTags.length === 0 ? (
              <p className="py-3 text-xs text-paper-400">
                No ONNX tags yet — click <strong>Auto-Tag</strong> above to classify your manga with WD-ViT-v3!
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {filteredTags.map((t) => {
                  const isInc = incTags.includes(t.name)
                  const isExc = excTags.includes(t.name)
                  return (
                    <button
                      key={t.name}
                      onClick={() => toggleInclude(t.name)}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        toggleExclude(t.name)
                      }}
                      className={`rounded-lg border px-2.5 py-1 text-xs transition ${
                        isInc
                          ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                          : isExc
                            ? 'border-hanko-400/50 bg-hanko-500/20 text-hanko-300 line-through'
                            : 'border-white/[0.07] bg-white/[0.03] text-paper-200 hover:border-white/20 hover:bg-white/[0.07]'
                      }`}
                    >
                      {t.name}
                      <span className="ml-1.5 font-mono text-[10px] text-paper-600">{t.count}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Series Count Header */}
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-lg font-bold tracking-tight text-paper-100">
          Library{' '}
          <span className="ml-1.5 font-mono text-sm font-normal text-paper-400">{series.length}</span>
        </h1>
      </div>

      {/* Main Cover Grid */}
      {loading ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7">
          {Array.from({ length: 14 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] animate-pulse rounded-2xl bg-ink-850" />
          ))}
        </div>
      ) : series.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-white/10 bg-ink-900/50 py-24 text-center">
          <BookOpen className="mb-4 h-12 w-12 text-paper-600" />
          <h3 className="text-lg font-semibold text-paper-100">No series found</h3>
          <p className="mt-1 max-w-md text-sm text-paper-400">
            Configure your manga library folder in{' '}
            <Link to="/settings" className="text-hanko-400 underline">
              Settings
            </Link>{' '}
            or browse{' '}
            <Link to="/discover" className="text-hanko-400 underline">
              Discover
            </Link>{' '}
            to track new manga.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7">
          {series.map((s) => {
            const pct = s.total_pages ? Math.min(100, Math.round(((s.read_pages || 0) / s.total_pages) * 100)) : 0
            return (
              <Link
                key={s.id}
                to={`/series/${s.id}`}
                className="cover-card group relative flex flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-ink-850"
              >
                <div className="relative aspect-[2/3] w-full overflow-hidden bg-ink-900">
                  <img
                    src={coverUrl(s.id, s.updated_at)}
                    alt={s.title}
                    loading="lazy"
                    className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
                  />
                  {/* Subtle bottom gradient for readability */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-ink-950 via-ink-950/40 to-transparent" />

                  {/* Top-left badges */}
                  <div className="absolute left-2 top-2 flex flex-wrap gap-1">
                    <span className="rounded-lg bg-ink-950/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-paper-100 backdrop-blur-md">
                      {s.chapter_count}
                    </span>
                    {s.translated_chapters ? (
                      <span
                        title="AI translated pages available"
                        className="flex items-center gap-1 rounded-lg bg-hanko-500/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white backdrop-blur-md"
                      >
                        <Languages className="h-3 w-3" />
                      </span>
                    ) : null}
                  </div>

                  {/* Top-right rating dot for non-general */}
                  {s.tagged_at && s.rating && s.rating !== 'general' ? (
                    <span
                      className={`absolute right-2 top-2 rounded-md border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider backdrop-blur-md ${
                        RATING_BADGE[s.rating] || 'bg-ink-950/80 text-paper-200 border-white/15'
                      }`}
                    >
                      {s.rating.slice(0, 4)}
                    </span>
                  ) : null}

                  {/* Reading progress bar */}
                  {pct > 0 && (
                    <div className="absolute inset-x-0 bottom-0 h-1 bg-white/15">
                      <div className="h-full bg-hanko-500" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>

                <div className="flex flex-1 flex-col justify-between p-3">
                  <h3 className="line-clamp-2 text-[13px] font-semibold leading-snug text-paper-100 group-hover:text-white">
                    {s.title}
                  </h3>
                  {s.tags && s.tags.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {s.tags.slice(0, 2).map((t) => (
                        <span
                          key={t.name}
                          className="truncate rounded-md bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-paper-400"
                        >
                          {t.name}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </Link>
            )
          })}
        </div>
      )}
    </main>
  )
}
