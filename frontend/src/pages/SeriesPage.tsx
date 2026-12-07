import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Columns2,
  ImageDown,
  Languages,
  LayoutGrid,
  List,
  Loader2,
  Play,
  RotateCcw,
  Rows3,
  Search,
  Sparkles,
  Square,
  Tag,
  X,
} from 'lucide-react'
import { api, chapterCoverUrl, coverUrl, proxyImageUrl } from '../api'
import type {
  Chapter,
  ReaderMode,
  ReadingDirection,
  RemoteCoverCandidate,
  Series,
  SimilarSeries,
  TagItem,
} from '../types'

export function SeriesPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const seriesId = Number(id)

  const [series, setSeries] = useState<Series | null>(null)
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [tags, setTags] = useState<TagItem[]>([])
  const [similar, setSimilar] = useState<SimilarSeries[]>([])
  const [loading, setLoading] = useState(true)
  const [toast, setToast] = useState('')
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid')

  // Volume Cover Autofetch modal state
  const [coverModalOpen, setCoverModalOpen] = useState(false)
  const [coverQuery, setCoverQuery] = useState('')
  const [coverCandidates, setCoverCandidates] = useState<RemoteCoverCandidate[]>([])
  const [searchingCovers, setSearchingCovers] = useState(false)
  const [applyingCover, setApplyingCover] = useState(false)

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(''), 3800)
  }

  const load = async () => {
    try {
      const data = await api.getSeries(seriesId)
      setSeries(data.series)
      setChapters(data.chapters)
      setTags(data.tags)
      setSimilar(data.similar)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    setLoading(true)
    load()
  }, [seriesId])

  if (loading || !series) {
    return (
      <div className="mx-auto max-w-6xl px-6 py-12">
        <div className="h-64 animate-pulse rounded-3xl bg-ink-850" />
      </div>
    )
  }

  const resumeChapter =
    chapters.find((c) => c.last_read_at && !c.completed) ||
    chapters.find((c) => !c.completed) ||
    chapters[0]

  const setPref = async (patch: Partial<Series>) => {
    const res = await api.patchSeries(seriesId, patch)
    setSeries(res.series)
    showToast('Reader preferences saved for this series')
  }

  const onTagSeries = async () => {
    await api.tagSeries(seriesId)
    showToast('Queued ONNX tag classification in background')
  }

  const onTranslateSeries = async () => {
    await api.queueTranslateSeries(seriesId)
    showToast('Queued full series background AI translation')
  }

  const onTranslateChapter = async (chId: number, e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    await api.queueTranslateChapter(chId)
    showToast('Queued chapter for background AI translation')
  }

  const searchRemoteCovers = async (q = series.title) => {
    setSearchingCovers(true)
    try {
      const res = await api.getRemoteCovers(seriesId, q)
      setCoverCandidates(res.candidates)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cover search failed')
    } finally {
      setSearchingCovers(false)
    }
  }

  const openCoverModal = () => {
    setCoverQuery(series.title)
    setCoverModalOpen(true)
    searchRemoteCovers(series.title)
  }

  const onAutoFetchCovers = async () => {
    setApplyingCover(true)
    try {
      const res = await api.fetchSeriesCovers(seriesId, { query: coverQuery || series.title })
      if (!res.matched) {
        showToast('No confident online match found — try editing the title query below.')
      } else {
        showToast(
          `Updated covers from ${res.provider}: ${res.volume_covers_applied || 0} volume cover(s) applied!`
        )
        setCoverModalOpen(false)
        await load()
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cover autofetch failed')
    } finally {
      setApplyingCover(false)
    }
  }

  const onApplyCandidate = async (cand: RemoteCoverCandidate) => {
    setApplyingCover(true)
    try {
      const res = await api.fetchSeriesCovers(seriesId, {
        provider: cand.provider,
        remote_id: cand.remote_id,
        cover_url: cand.cover_url,
      })
      showToast(
        `Applied "${cand.title}" (${cand.provider}) — ${res.volume_covers_applied || 0} volume cover(s) matched!`
      )
      setCoverModalOpen(false)
      await load()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to apply covers')
    } finally {
      setApplyingCover(false)
    }
  }

  const onResetCovers = async () => {
    setApplyingCover(true)
    try {
      await api.resetSeriesCovers(seriesId)
      showToast('Reset covers back to local CBZ page-1 artwork')
      setCoverModalOpen(false)
      await load()
    } finally {
      setApplyingCover(false)
    }
  }

  const mode: ReaderMode = series.reader_mode || 'double'
  const dir: ReadingDirection = series.reading_direction || 'rtl'
  const coverVer = series.updated_at

  return (
    <main className="relative pb-24">
      {/* Atmospheric Hero Backdrop */}
      <div className="relative overflow-hidden border-b border-white/[0.06] bg-ink-900">
        <div
          className="pointer-events-none absolute inset-0 scale-110 bg-cover bg-center opacity-20 blur-3xl"
          style={{ backgroundImage: `url(${coverUrl(series.id, coverVer)})` }}
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink-950 via-ink-950/75 to-ink-950/30" />

        <div className="relative mx-auto max-w-6xl px-4 pb-10 pt-6 sm:px-6">
          <Link
            to="/"
            className="mb-6 inline-flex items-center gap-2 rounded-xl border border-white/10 bg-ink-950/60 px-3 py-1.5 text-xs font-medium text-paper-200 backdrop-blur-md transition hover:border-white/25 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Library
          </Link>

          <div className="flex flex-col gap-6 sm:flex-row sm:items-end">
            <img
              src={coverUrl(series.id, coverVer)}
              alt={series.title}
              className="aspect-[2/3] w-44 shrink-0 rounded-2xl border border-white/15 object-cover shadow-2xl sm:w-52"
            />
            <div className="flex-1 space-y-4">
              <div>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-0.5 font-mono text-xs text-paper-200">
                    {chapters.length} {chapters.length === 1 ? 'Volume' : 'Volumes / Chapters'}
                  </span>
                  {series.author ? (
                    <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-xs text-paper-300">
                      {series.author}
                    </span>
                  ) : null}
                  {series.tagged_at && (
                    <span className="rounded-lg border border-hanko-500/30 bg-hanko-500/15 px-2.5 py-0.5 font-mono text-xs uppercase text-hanko-400">
                      {series.rating}
                    </span>
                  )}
                </div>
                <h1 className="text-2xl font-extrabold tracking-tight text-paper-100 sm:text-4xl">
                  {series.title}
                </h1>
                {series.description ? (
                  <p className="mt-2 line-clamp-4 max-w-2xl text-sm leading-relaxed text-paper-400">
                    {series.description}
                  </p>
                ) : null}
              </div>

              {/* Primary Action Row */}
              <div className="flex flex-wrap items-center gap-2.5">
                {resumeChapter ? (
                  <button
                    onClick={() => navigate(`/read/${resumeChapter.id}`)}
                    className="flex items-center gap-2 rounded-xl bg-hanko-500 px-5 py-2.5 text-sm font-bold text-white shadow-[0_8px_24px_rgba(255,71,87,0.35)] transition hover:bg-hanko-400"
                  >
                    <Play className="h-4 w-4 fill-white" />
                    {resumeChapter.read_page > 0 ? `Continue · ${resumeChapter.title}` : 'Start Reading'}
                  </button>
                ) : null}

                <button
                  onClick={openCoverModal}
                  className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2.5 text-sm font-medium text-paper-100 transition hover:border-sky-400/40 hover:bg-sky-400/10 hover:text-sky-200"
                >
                  <ImageDown className="h-4 w-4 text-sky-300" />
                  Fetch Covers
                </button>

                <button
                  onClick={onTagSeries}
                  className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2.5 text-sm font-medium text-paper-100 transition hover:border-amber-400/40 hover:bg-amber-400/10 hover:text-amber-200"
                >
                  <Sparkles className="h-4 w-4 text-amber-300" />
                  {series.tagged_at ? 'Re-Tag (ONNX)' : 'Auto-Tag (ONNX)'}
                </button>

                <button
                  onClick={onTranslateSeries}
                  className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2.5 text-sm font-medium text-paper-100 transition hover:border-hanko-400/40 hover:bg-hanko-500/15 hover:text-hanko-300"
                >
                  <Languages className="h-4 w-4 text-hanko-400" />
                  Translate All (BG)
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="mx-auto max-w-6xl space-y-8 px-4 pt-8 sm:px-6">
        {toast ? (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-2.5 text-sm text-emerald-200">
            {toast}
          </div>
        ) : null}

        {/* Per-Series Reader Preferences */}
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.07] bg-ink-900/80 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-paper-400">
              Mode
            </span>
            {(
              [
                ['double', '2-Page', Columns2],
                ['single', 'Single', Square],
                ['webtoon', 'Webtoon', Rows3],
              ] as const
            ).map(([m, label, Icon]) => (
              <button
                key={m}
                onClick={() => setPref({ reader_mode: m })}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  mode === m
                    ? 'bg-hanko-500 text-white'
                    : 'bg-white/[0.05] text-paper-300 hover:bg-white/[0.1]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-paper-400">
              Direction
            </span>
            <button
              onClick={() => setPref({ reading_direction: 'rtl' })}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                dir === 'rtl'
                  ? 'bg-white/15 font-bold text-paper-100'
                  : 'bg-white/[0.04] text-paper-400 hover:bg-white/[0.08]'
              }`}
            >
              ← Right-to-Left
            </button>
            <button
              onClick={() => setPref({ reading_direction: 'ltr' })}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                dir === 'ltr'
                  ? 'bg-white/15 font-bold text-paper-100'
                  : 'bg-white/[0.04] text-paper-400 hover:bg-white/[0.08]'
              }`}
            >
              Left-to-Right →
            </button>
            <button
              onClick={() => setPref({ cover_offset: !(series.cover_offset ?? true) })}
              className={`ml-1 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                (series.cover_offset ?? true)
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/10 bg-white/[0.04] text-paper-400'
              }`}
            >
              Cover Offset: {(series.cover_offset ?? true) ? 'ON' : 'OFF'}
            </button>
            <button
              onClick={() => setPref({ trim_margins: !series.trim_margins })}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                series.trim_margins
                  ? 'border-sky-400/40 bg-sky-500/15 text-sky-300'
                  : 'border-white/10 bg-white/[0.04] text-paper-400'
              }`}
            >
              Trim Margins: {series.trim_margins ? 'ON' : 'OFF'}
            </button>
          </div>
        </section>

        {/* ONNX Tags */}
        {tags.length > 0 && (
          <section>
            <h2 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-paper-400">
              <Tag className="h-3.5 w-3.5 text-hanko-400" />
              ONNX Visual Tags
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {tags.map((t) => (
                <Link
                  key={t.name}
                  to={`/?tags=${encodeURIComponent(t.name)}`}
                  className="rounded-lg border border-white/[0.08] bg-ink-850 px-2.5 py-1 text-xs text-paper-200 transition hover:border-hanko-500/40 hover:bg-hanko-500/10 hover:text-white"
                >
                  {t.name}
                  {t.score ? (
                    <span className="ml-1.5 font-mono text-[10px] text-paper-600">
                      {Math.round(t.score * 100)}%
                    </span>
                  ) : null}
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Chapter / Volume List with Volume Covers */}
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-paper-400">
              <BookOpen className="h-3.5 w-3.5 text-hanko-400" />
              Volumes &amp; Chapters
            </h2>
            <div className="flex items-center rounded-lg border border-white/10 bg-ink-900 p-0.5">
              <button
                onClick={() => setViewMode('grid')}
                title="Volume Cover Grid"
                className={`rounded-md p-1.5 transition ${
                  viewMode === 'grid' ? 'bg-white/12 text-paper-100' : 'text-paper-400 hover:text-paper-200'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setViewMode('list')}
                title="Compact List"
                className={`rounded-md p-1.5 transition ${
                  viewMode === 'list' ? 'bg-white/12 text-paper-100' : 'text-paper-400 hover:text-paper-200'
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {viewMode === 'grid' ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {chapters.map((ch) => {
                const pct = ch.page_count
                  ? Math.min(100, Math.round(((ch.completed ? ch.page_count : ch.read_page) / ch.page_count) * 100))
                  : 0
                return (
                  <Link
                    key={ch.id}
                    to={`/read/${ch.id}`}
                    className="cover-card group relative flex flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-ink-850 transition hover:border-hanko-500/40"
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden bg-ink-900">
                      <img
                        src={chapterCoverUrl(ch.id, coverVer)}
                        alt={ch.title}
                        loading="lazy"
                        className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
                      />
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-ink-950 via-ink-950/35 to-transparent" />

                      <div className="absolute left-2 top-2 flex items-center gap-1">
                        {ch.completed ? (
                          <span className="rounded-md bg-emerald-500/90 p-1 text-white shadow">
                            <CheckCircle2 className="h-3 w-3" />
                          </span>
                        ) : null}
                        {ch.translated_pages ? (
                          <span className="flex items-center gap-1 rounded-md bg-ink-950/85 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300 backdrop-blur-md">
                            <Languages className="h-3 w-3" />
                            {ch.translated_pages}/{ch.page_count}
                          </span>
                        ) : null}
                      </div>

                      <button
                        onClick={(e) => onTranslateChapter(ch.id, e)}
                        title="Queue background AI translation"
                        className="absolute right-2 top-2 rounded-lg border border-white/15 bg-ink-950/80 p-1.5 text-paper-200 opacity-0 backdrop-blur-md transition hover:border-hanko-500/50 hover:bg-hanko-500 hover:text-white group-hover:opacity-100"
                      >
                        <Languages className="h-3.5 w-3.5" />
                      </button>

                      {pct > 0 && (
                        <div className="absolute inset-x-0 bottom-0 h-1 bg-white/15">
                          <div className="h-full bg-hanko-500" style={{ width: `${pct}%` }} />
                        </div>
                      )}
                    </div>

                    <div className="p-2.5">
                      <div className="truncate text-xs font-semibold text-paper-100 group-hover:text-white">
                        {ch.title}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-paper-400">
                        <span>{ch.page_count}p</span>
                        {ch.read_page > 0 && !ch.completed ? (
                          <span className="text-hanko-400">p.{ch.read_page + 1}</span>
                        ) : null}
                      </div>
                    </div>
                  </Link>
                )
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {chapters.map((ch) => {
                const pct = ch.page_count
                  ? Math.min(100, Math.round(((ch.completed ? ch.page_count : ch.read_page) / ch.page_count) * 100))
                  : 0
                return (
                  <Link
                    key={ch.id}
                    to={`/read/${ch.id}`}
                    className="group relative flex items-center justify-between overflow-hidden rounded-xl border border-white/[0.06] bg-ink-850 px-3 py-2.5 transition hover:border-hanko-500/40 hover:bg-ink-800"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3 pr-3">
                      <img
                        src={chapterCoverUrl(ch.id, coverVer)}
                        alt={ch.title}
                        loading="lazy"
                        className="h-14 w-10 shrink-0 rounded-md object-cover"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          {ch.completed ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                          ) : null}
                          <span className="truncate text-sm font-semibold text-paper-100 group-hover:text-white">
                            {ch.title}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-3 font-mono text-[11px] text-paper-400">
                          <span>{ch.page_count} pages</span>
                          {ch.read_page > 0 && !ch.completed ? (
                            <span className="text-hanko-400">p.{ch.read_page + 1}</span>
                          ) : null}
                          {ch.translated_pages ? (
                            <span className="flex items-center gap-1 text-emerald-300">
                              <Languages className="h-3 w-3" />
                              {ch.translated_pages}/{ch.page_count}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <button
                      onClick={(e) => onTranslateChapter(ch.id, e)}
                      title="Queue background AI translation for this chapter"
                      className="rounded-lg border border-white/10 bg-white/[0.04] p-2 text-paper-400 transition hover:border-hanko-500/40 hover:bg-hanko-500/15 hover:text-hanko-300"
                    >
                      <Languages className="h-4 w-4" />
                    </button>

                    {pct > 0 && (
                      <div className="absolute inset-x-0 bottom-0 h-0.5 bg-white/10">
                        <div className="h-full bg-hanko-500" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </Link>
                )
              })}
            </div>
          )}
        </section>

        {/* Similar Series (ONNX Cosine Similarity) */}
        {similar.length > 0 && (
          <section>
            <h2 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-paper-400">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              Similar by Visual Tags
            </h2>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-6">
              {similar.map((sim) => (
                <Link
                  key={sim.id}
                  to={`/series/${sim.id}`}
                  className="cover-card group overflow-hidden rounded-xl border border-white/[0.06] bg-ink-850"
                >
                  <div className="relative aspect-[2/3] overflow-hidden bg-ink-900">
                    <img
                      src={coverUrl(sim.id)}
                      alt={sim.title}
                      loading="lazy"
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    />
                    <span className="absolute right-1.5 top-1.5 rounded-md bg-ink-950/85 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                      {Math.round(sim.similarity * 100)}%
                    </span>
                  </div>
                  <div className="p-2 text-xs font-medium line-clamp-2 text-paper-200">{sim.title}</div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Volume Cover Autofetch Modal */}
      {coverModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setCoverModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/10 bg-ink-900 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold text-paper-100">
                  <ImageDown className="h-4 w-4 text-sky-400" />
                  Volume Cover Autofetch
                </h2>
                <p className="text-xs text-paper-400">
                  Fetch official series &amp; per-volume tankobon covers from MangaDex or AniList.
                </p>
              </div>
              <button
                onClick={() => setCoverModalOpen(false)}
                className="rounded-lg p-1.5 text-paper-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 border-b border-white/[0.07] px-5 py-3.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  searchRemoteCovers(coverQuery)
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <div className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-paper-400" />
                  <input
                    value={coverQuery}
                    onChange={(e) => setCoverQuery(e.target.value)}
                    placeholder="Search English, Romaji, or Japanese title..."
                    className="w-full rounded-xl border border-white/10 bg-ink-950 py-2 pl-9 pr-3 text-sm text-paper-100 focus:border-hanko-500/60 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searchingCovers}
                  className="rounded-xl border border-white/10 bg-white/[0.06] px-4 py-2 text-xs font-semibold text-paper-100 hover:bg-white/12 disabled:opacity-50"
                >
                  Search
                </button>
                <button
                  type="button"
                  onClick={onAutoFetchCovers}
                  disabled={applyingCover}
                  className="rounded-xl bg-hanko-500 px-4 py-2 text-xs font-bold text-white hover:bg-hanko-400 disabled:opacity-50"
                >
                  {applyingCover ? 'Applying...' : 'Auto-Match Best'}
                </button>
                <button
                  type="button"
                  onClick={onResetCovers}
                  disabled={applyingCover}
                  title="Revert to page-1 covers from your local CBZ files"
                  className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-paper-300 hover:bg-white/10"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </button>
              </form>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              {searchingCovers ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-6 w-6 animate-spin text-hanko-500" />
                </div>
              ) : coverCandidates.length === 0 ? (
                <div className="py-10 text-center text-sm text-paper-400">
                  No matches found. Try searching with the Japanese or English title.
                </div>
              ) : (
                coverCandidates.map((cand) => (
                  <div
                    key={`${cand.provider}:${cand.remote_id}`}
                    className="rounded-2xl border border-white/[0.08] bg-ink-850 p-3.5"
                  >
                    <div className="flex gap-3.5">
                      {cand.cover_url ? (
                        <img
                          src={proxyImageUrl(cand.cover_url)}
                          alt={cand.title}
                          referrerPolicy="no-referrer"
                          className="h-28 w-20 shrink-0 rounded-xl bg-ink-900 object-cover"
                        />
                      ) : (
                        <div className="h-28 w-20 shrink-0 rounded-xl bg-ink-900" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[10px] uppercase text-paper-200">
                            {cand.provider}
                          </span>
                          <span className="font-mono text-[11px] text-emerald-300">
                            {Math.round(cand.score * 100)}% match
                          </span>
                          {cand.year ? (
                            <span className="font-mono text-[11px] text-paper-400">{cand.year}</span>
                          ) : null}
                          {cand.volumes && cand.volumes.length > 0 ? (
                            <span className="rounded-md bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                              {cand.volumes.length} volume covers
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1 truncate text-sm font-bold text-paper-100">{cand.title}</div>
                        {cand.author ? (
                          <div className="text-xs text-paper-400">{cand.author}</div>
                        ) : null}
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <button
                            onClick={() => onApplyCandidate(cand)}
                            disabled={applyingCover}
                            className="rounded-lg bg-hanko-500 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-hanko-400 disabled:opacity-50"
                          >
                            {applyingCover
                              ? 'Downloading...'
                              : cand.provider === 'mangadex'
                                ? `Apply Series + Volume Covers`
                                : 'Apply Series Cover'}
                          </button>
                        </div>
                      </div>
                    </div>

                    {cand.volumes && cand.volumes.length > 0 && (
                      <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pb-1">
                        {cand.volumes.slice(0, 14).map((vc) => (
                          <div key={vc.id} className="w-14 shrink-0 text-center">
                            <img
                              src={proxyImageUrl(vc.url)}
                              alt={`Vol ${vc.volume}`}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              className="aspect-[2/3] w-14 rounded-lg bg-ink-900 object-cover"
                            />
                            <div className="mt-0.5 truncate font-mono text-[9px] text-paper-400">
                              {vc.volume ? `v${vc.volume}` : 'cover'}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
