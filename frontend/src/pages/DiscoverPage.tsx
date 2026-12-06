import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  BookOpen,
  Compass,
  Download,
  Filter,
  Loader2,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react'
import { api, proxyImageUrl } from '../api'
import type { RemoteSeries, RemoteSource, RemoteTag, TrackedSource } from '../types'

const CONTENT_RATINGS = [
  { id: 'safe', label: 'Safe' },
  { id: 'suggestive', label: 'Suggestive' },
  { id: 'erotica', label: 'Erotica' },
  { id: 'pornographic', label: '18+' },
] as const

const TAG_GROUPS = ['genre', 'theme', 'format', 'content'] as const

export function DiscoverPage() {
  const [sources, setSources] = useState<RemoteSource[]>([])
  const [sourceId, setSourceId] = useState('mangadex')
  const [lang, setLang] = useState('en')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('popular')
  const [status, setStatus] = useState('')
  const [ratings, setRatings] = useState<string[]>(['safe', 'suggestive', 'erotica'])

  const [sourceTags, setSourceTags] = useState<RemoteTag[]>([])
  const [incTags, setIncTags] = useState<string[]>([])
  const [excTags, setExcTags] = useState<string[]>([])
  const [showTags, setShowTags] = useState(false)
  const [tagFilter, setTagFilter] = useState('')
  const [activeGroup, setActiveGroup] = useState<string>('all')

  const [results, setResults] = useState<RemoteSeries[]>([])
  const [tracked, setTracked] = useState<TrackedSource[]>([])
  const [loading, setLoading] = useState(false)
  const [checking, setChecking] = useState(false)
  const [toast, setToast] = useState('')

  const showToast = (m: string) => {
    setToast(m)
    setTimeout(() => setToast(''), 3500)
  }

  const loadTracked = async () => {
    const res = await api.listTracked()
    setTracked(res.items)
  }

  const runSearch = useCallback(
    async (opts?: {
      sid?: string
      query?: string
      tags?: string[]
      exclude_tags?: string[]
      ratings?: string[]
      status?: string
      sort?: string
    }) => {
      const sid = opts?.sid ?? sourceId
      const query = opts?.query ?? q
      const tInc = opts?.tags ?? incTags
      const tExc = opts?.exclude_tags ?? excTags
      const tRat = opts?.ratings ?? ratings
      const tStat = opts?.status ?? status
      const tSort = opts?.sort ?? sort
      setLoading(true)
      try {
        const res = await api.searchSource(sid, {
          q: query,
          tags: tInc,
          exclude_tags: tExc,
          ratings: tRat,
          status: tStat,
          sort: query.trim() && tSort === 'popular' ? 'relevance' : tSort,
          limit: 30,
        })
        setResults(res.items)
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'Search failed')
      } finally {
        setLoading(false)
      }
    },
    [sourceId, q, incTags, excTags, ratings, status, sort]
  )

  // Initial load: sources + tracked
  useEffect(() => {
    api.listSources().then((r) => {
      setSources(r.sources)
      if (r.sources[0]) {
        const firstId = r.sources[0].id
        setSourceId(firstId)
        api
          .getSourceTags(firstId)
          .then((tr) => setSourceTags(tr.tags))
          .catch(() => setSourceTags([]))
      }
    })
    loadTracked()
  }, [])

  // Load tags when source changes
  useEffect(() => {
    if (!sourceId) return
    api
      .getSourceTags(sourceId)
      .then((tr) => setSourceTags(tr.tags))
      .catch(() => setSourceTags([]))
  }, [sourceId])

  // Auto re-query when filters change
  useEffect(() => {
    if (!sourceId) return
    runSearch()
  }, [sourceId, incTags, excTags, ratings, status, sort])

  const tagById = useMemo(() => {
    const m = new Map<string, RemoteTag>()
    for (const t of sourceTags) m.set(t.id, t)
    return m
  }, [sourceTags])

  const visibleTags = useMemo(() => {
    const f = tagFilter.trim().toLowerCase()
    return sourceTags.filter((t) => {
      if (activeGroup !== 'all' && t.group !== activeGroup) return false
      if (f && !t.name.toLowerCase().includes(f)) return false
      return true
    })
  }, [sourceTags, activeGroup, tagFilter])

  const toggleInclude = (id: string) => {
    setExcTags((prev) => prev.filter((x) => x !== id))
    setIncTags((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const toggleExclude = (id: string) => {
    setIncTags((prev) => prev.filter((x) => x !== id))
    setExcTags((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const toggleRating = (id: string) => {
    setRatings((prev) => {
      if (prev.includes(id)) {
        const next = prev.filter((x) => x !== id)
        return next.length ? next : ['safe']
      }
      return [...prev, id]
    })
  }

  const onTrack = async (item: RemoteSeries) => {
    try {
      const res = await api.trackSeries({
        source_id: item.source_id,
        remote_id: item.remote_id,
        lang,
        auto_download: true,
        download_now: true,
      })
      showToast(`Tracking "${res.title}" — queued ${res.queued_downloads} chapters for download!`)
      loadTracked()
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Track failed')
    }
  }

  const onUntrack = async (id: number) => {
    await api.untrackSeries(id)
    loadTracked()
  }

  const onCheckUpdates = async () => {
    setChecking(true)
    try {
      const r = await api.checkTracked()
      showToast(`Checked ${r.checked} tracked manga — queued ${r.queued_downloads} new chapters`)
    } finally {
      setChecking(false)
    }
  }

  const trackedIds = new Set(tracked.map((t) => `${t.source_id}:${t.remote_id}:${t.lang}`))

  return (
    <main className="mx-auto max-w-[1680px] space-y-10 px-4 pb-20 pt-6 sm:px-6">
      {toast ? (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-2.5 text-sm text-emerald-200">
          {toast}
        </div>
      ) : null}

      {/* Tracked Auto-Fetch Subscriptions */}
      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-paper-100">
              <Compass className="h-5 w-5 text-hanko-400" />
              Auto-Fetch Subscriptions
            </h1>
            <p className="text-xs text-paper-400">
              Koma checks tracked series on schedule and downloads new chapters as clean .cbz archives automatically.
            </p>
          </div>
          <button
            onClick={onCheckUpdates}
            disabled={checking}
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-ink-850 px-4 py-2 text-xs font-semibold text-paper-100 transition hover:border-hanko-500/40 hover:bg-ink-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-hanko-400 ${checking ? 'animate-spin' : ''}`} />
            Check Updates Now
          </button>
        </div>

        {tracked.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/10 bg-ink-900/50 p-6 text-center text-sm text-paper-400">
            No tracked manga yet — search below and click <strong>Track &amp; Fetch</strong> on any series.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {tracked.map((t) => (
              <div
                key={t.id}
                className="flex items-center gap-3 rounded-2xl border border-white/[0.07] bg-ink-850 p-3"
              >
                {t.cover_url ? (
                  <img
                    src={proxyImageUrl(t.cover_url)}
                    alt={t.title}
                    referrerPolicy="no-referrer"
                    className="h-20 w-14 shrink-0 rounded-lg bg-ink-900 object-cover"
                  />
                ) : (
                  <div className="flex h-20 w-14 shrink-0 items-center justify-center rounded-lg bg-ink-900 text-paper-600">
                    <BookOpen className="h-5 w-5" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-paper-100">{t.title}</div>
                  <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-paper-400">
                    <span className="uppercase">{t.source_id}</span>
                    <span>·</span>
                    <span className="uppercase text-hanko-400">{t.lang}</span>
                    <span>·</span>
                    <span>{t.downloaded_count} ch downloaded</span>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    {t.series_id ? (
                      <Link
                        to={`/series/${t.series_id}`}
                        className="rounded-lg bg-white/[0.07] px-2.5 py-1 text-xs font-medium text-paper-100 hover:bg-white/15"
                      >
                        Open in Library
                      </Link>
                    ) : null}
                    <button
                      onClick={() => onUntrack(t.id)}
                      className="rounded-lg p-1.5 text-paper-400 hover:bg-hanko-500/15 hover:text-hanko-400"
                      title="Untrack"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Source Browser & Tag Filters */}
      <section className="space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            runSearch()
          }}
          className="flex flex-wrap items-center gap-2.5"
        >
          <select
            value={sourceId}
            onChange={(e) => {
              setSourceId(e.target.value)
              setIncTags([])
              setExcTags([])
            }}
            className="rounded-xl border border-white/10 bg-ink-850 px-3.5 py-2.5 text-sm font-medium text-paper-100 focus:border-hanko-500/60 focus:outline-none"
          >
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            title="Chapter download language"
            className="rounded-xl border border-white/10 bg-ink-850 px-3 py-2.5 font-mono text-sm uppercase text-paper-200 focus:border-hanko-500/60 focus:outline-none"
          >
            {['en', 'ja', 'it', 'es', 'fr', 'de'].map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>

          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-paper-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search manga to track & auto-download..."
              className="w-full rounded-xl border border-white/10 bg-ink-850 py-2.5 pl-10 pr-9 text-sm text-paper-100 placeholder:text-paper-600 focus:border-hanko-500/60 focus:outline-none"
            />
            {q ? (
              <button
                type="button"
                onClick={() => {
                  setQ('')
                  runSearch({ query: '' })
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-paper-400 hover:text-paper-100"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="rounded-xl border border-white/10 bg-ink-850 px-3 py-2.5 text-sm text-paper-200 focus:border-hanko-500/60 focus:outline-none"
          >
            <option value="popular">Sort: Popular</option>
            <option value="rating">Sort: Top Rated</option>
            <option value="latest">Sort: Latest Chapter</option>
            <option value="relevance">Sort: Relevance</option>
          </select>

          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="rounded-xl border border-white/10 bg-ink-850 px-3 py-2.5 text-sm text-paper-200 focus:border-hanko-500/60 focus:outline-none"
          >
            <option value="">All Status</option>
            <option value="ongoing">Ongoing</option>
            <option value="completed">Completed</option>
            <option value="hiatus">Hiatus</option>
          </select>

          <button
            type="button"
            onClick={() => setShowTags((v) => !v)}
            className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-medium transition ${
              showTags || incTags.length || excTags.length
                ? 'border-hanko-500/50 bg-hanko-500/15 text-hanko-400'
                : 'border-white/10 bg-ink-850 text-paper-200 hover:border-white/25'
            }`}
          >
            <Filter className="h-4 w-4" />
            <span>Tags</span>
            {incTags.length + excTags.length > 0 ? (
              <span className="rounded-full bg-hanko-500 px-1.5 font-mono text-[10px] text-white">
                {incTags.length + excTags.length}
              </span>
            ) : null}
          </button>

          <button
            type="submit"
            className="rounded-xl bg-hanko-500 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-hanko-400"
          >
            Search
          </button>
        </form>

        {/* Content Rating Quick Bar + Active Tag Chips */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-paper-400">
              Rating
            </span>
            {CONTENT_RATINGS.map((cr) => {
              const active = ratings.includes(cr.id)
              return (
                <button
                  key={cr.id}
                  type="button"
                  onClick={() => toggleRating(cr.id)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? 'border-white/20 bg-white/12 text-paper-100'
                      : 'border-white/[0.06] bg-ink-900 text-paper-400 hover:text-paper-200'
                  }`}
                >
                  {cr.label}
                </button>
              )
            })}
          </div>

          {(incTags.length > 0 || excTags.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {incTags.map((id) => (
                <button
                  key={`inc-${id}`}
                  onClick={() => toggleInclude(id)}
                  className="flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25"
                >
                  <span>+{tagById.get(id)?.name || id}</span>
                  <X className="h-3 w-3" />
                </button>
              ))}
              {excTags.map((id) => (
                <button
                  key={`exc-${id}`}
                  onClick={() => toggleExclude(id)}
                  className="flex items-center gap-1 rounded-full border border-hanko-500/40 bg-hanko-500/15 px-2.5 py-0.5 text-xs font-medium text-hanko-400 hover:bg-hanko-500/25"
                >
                  <span>−{tagById.get(id)?.name || id}</span>
                  <X className="h-3 w-3" />
                </button>
              ))}
              <button
                onClick={() => {
                  setIncTags([])
                  setExcTags([])
                }}
                className="ml-1 text-xs text-paper-400 underline-offset-2 hover:text-paper-100 hover:underline"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        {/* Expandable Source Tag Filter Panel */}
        {showTags && (
          <div className="rounded-2xl border border-white/[0.08] bg-ink-900/95 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Tag className="mr-1 h-3.5 w-3.5 text-hanko-400" />
                {(['all', ...TAG_GROUPS] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setActiveGroup(g)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium capitalize transition ${
                      activeGroup === g
                        ? 'bg-hanko-500 text-white'
                        : 'bg-white/[0.05] text-paper-300 hover:bg-white/10'
                    }`}
                  >
                    {g}
                  </button>
                ))}
                <span className="ml-2 hidden text-xs text-paper-400 sm:inline">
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
            <div className="flex max-h-56 flex-wrap gap-1.5 overflow-y-auto pr-1">
              {visibleTags.map((t) => {
                const isInc = incTags.includes(t.id)
                const isExc = excTags.includes(t.id)
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleInclude(t.id)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      toggleExclude(t.id)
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
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Results Grid */}
        {loading ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="aspect-[2/3] animate-pulse rounded-2xl bg-ink-850" />
            ))}
          </div>
        ) : results.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/10 bg-ink-900/50 py-16 text-center text-sm text-paper-400">
            No manga matched those filters. Try removing a tag or widening the search.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {results.map((item) => {
              const isTracked = trackedIds.has(`${item.source_id}:${item.remote_id}:${lang}`)
              return (
                <div
                  key={item.remote_id}
                  className="cover-card group flex flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-ink-850"
                >
                  <div className="relative aspect-[2/3] overflow-hidden bg-ink-900">
                    {item.cover_url ? (
                      <img
                        src={proxyImageUrl(item.cover_url)}
                        alt={item.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-paper-600">
                        <BookOpen className="h-10 w-10" />
                      </div>
                    )}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-ink-950 via-ink-950/30 to-transparent" />
                    {item.status ? (
                      <span className="absolute left-2 top-2 rounded-md bg-ink-950/80 px-2 py-0.5 font-mono text-[10px] uppercase text-paper-200 backdrop-blur-md">
                        {item.status}
                      </span>
                    ) : null}
                    {item.year ? (
                      <span className="absolute right-2 top-2 rounded-md bg-ink-950/80 px-1.5 py-0.5 font-mono text-[10px] text-paper-300 backdrop-blur-md">
                        {item.year}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-1 flex-col justify-between p-3">
                    <div>
                      <h3 className="line-clamp-2 text-[13px] font-semibold leading-snug text-paper-100">
                        {item.title}
                      </h3>
                      {item.author ? (
                        <div className="mt-1 truncate text-[11px] text-paper-400">{item.author}</div>
                      ) : null}
                      {item.tags && item.tags.length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {item.tags.slice(0, 3).map((t) => (
                            <span
                              key={t}
                              className="truncate rounded-md bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-paper-400"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <button
                      onClick={() => onTrack(item)}
                      disabled={isTracked}
                      className={`mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
                        isTracked
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-white/[0.08] text-paper-100 hover:bg-hanko-500 hover:text-white'
                      }`}
                    >
                      <Download className="h-3.5 w-3.5" />
                      {isTracked ? 'Tracking' : 'Track & Fetch'}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </main>
  )
}
