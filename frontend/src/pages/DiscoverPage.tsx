import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Compass, Download, Loader2, RefreshCw, Search, Trash2 } from 'lucide-react'
import { api } from '../api'
import type { RemoteSeries, RemoteSource, TrackedSource } from '../types'

export function DiscoverPage() {
  const [sources, setSources] = useState<RemoteSource[]>([])
  const [sourceId, setSourceId] = useState('mangadex')
  const [lang, setLang] = useState('en')
  const [q, setQ] = useState('')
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

  const runSearch = async (sid = sourceId, query = q) => {
    setLoading(true)
    try {
      const res = await api.searchSource(sid, query)
      setResults(res.items)
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Search failed')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    api.listSources().then((r) => {
      setSources(r.sources)
      if (r.sources[0]) {
        setSourceId(r.sources[0].id)
        runSearch(r.sources[0].id, '')
      }
    })
    loadTracked()
  }, [])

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
            No tracked manga yet — search below and click <strong>Track & Download</strong> on any series.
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
                    src={t.cover_url}
                    alt={t.title}
                    className="h-20 w-14 shrink-0 rounded-lg object-cover"
                  />
                ) : (
                  <div className="h-20 w-14 shrink-0 rounded-lg bg-ink-900" />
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

      {/* Source Browser */}
      <section>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            runSearch(sourceId, q)
          }}
          className="mb-6 flex flex-wrap items-center gap-3"
        >
          <select
            value={sourceId}
            onChange={(e) => setSourceId(e.target.value)}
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
            className="rounded-xl border border-white/10 bg-ink-850 px-3 py-2.5 font-mono text-sm uppercase text-paper-200 focus:border-hanko-500/60 focus:outline-none"
          >
            {['en', 'ja', 'it', 'es', 'fr', 'de'].map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>

          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-paper-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search manga to track & auto-download..."
              className="w-full rounded-xl border border-white/10 bg-ink-850 py-2.5 pl-10 pr-4 text-sm text-paper-100 placeholder:text-paper-600 focus:border-hanko-500/60 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            className="rounded-xl bg-hanko-500 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-hanko-400"
          >
            Search
          </button>
        </form>

        {loading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-8 w-8 animate-spin text-hanko-500" />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {results.map((item) => {
              const isTracked = trackedIds.has(`${item.source_id}:${item.remote_id}:${lang}`)
              return (
                <div
                  key={item.remote_id}
                  className="flex flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-ink-850"
                >
                  <div className="relative aspect-[2/3] overflow-hidden bg-ink-900">
                    {item.cover_url ? (
                      <img
                        src={item.cover_url}
                        alt={item.title}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : null}
                    {item.status ? (
                      <span className="absolute left-2 top-2 rounded-md bg-ink-950/80 px-2 py-0.5 font-mono text-[10px] uppercase text-paper-200 backdrop-blur-md">
                        {item.status}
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
