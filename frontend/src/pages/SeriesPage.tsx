import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Columns2,
  Languages,
  Play,
  Rows3,
  Sparkles,
  Square,
  Tag,
} from 'lucide-react'
import { api, coverUrl } from '../api'
import type { Chapter, ReaderMode, ReadingDirection, Series, SimilarSeries, TagItem } from '../types'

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

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(''), 3000)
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

  // Find resume chapter (most recently read incomplete chapter, else first unread, else first)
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

  const mode: ReaderMode = series.reader_mode || 'double'
  const dir: ReadingDirection = series.reading_direction || 'rtl'

  return (
    <main className="relative pb-24">
      {/* Atmospheric Hero Backdrop */}
      <div className="relative overflow-hidden border-b border-white/[0.06] bg-ink-900">
        <div
          className="pointer-events-none absolute inset-0 scale-110 bg-cover bg-center opacity-20 blur-3xl"
          style={{ backgroundImage: `url(${coverUrl(series.id)})` }}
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
              src={coverUrl(series.id)}
              alt={series.title}
              className="aspect-[2/3] w-44 shrink-0 rounded-2xl border border-white/15 object-cover shadow-2xl sm:w-52"
            />
            <div className="flex-1 space-y-4">
              <div>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-0.5 font-mono text-xs text-paper-200">
                    {chapters.length} {chapters.length === 1 ? 'Volume' : 'Volumes / Chapters'}
                  </span>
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
                  <p className="mt-2 max-w-2xl text-sm leading-relaxed text-paper-400">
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
            {(['rtl', 'ltr'] as const).map((d) => (
              <button
                key={d}
                onClick={() => setPref({ reading_direction: d })}
                className={`rounded-lg px-3 py-1.5 font-mono text-xs uppercase transition ${
                  dir === d
                    ? 'bg-white/15 font-bold text-paper-100'
                    : 'bg-white/[0.04] text-paper-400 hover:bg-white/[0.08]'
                }`}
              >
                {d}
              </button>
            ))}
            <button
              onClick={() => setPref({ cover_offset: !(series.cover_offset ?? true) })}
              className={`ml-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                (series.cover_offset ?? true)
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/10 bg-white/[0.04] text-paper-400'
              }`}
            >
              Cover Offset: {(series.cover_offset ?? true) ? 'ON' : 'OFF'}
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

        {/* Chapter / Volume List */}
        <section>
          <h2 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-paper-400">
            <BookOpen className="h-3.5 w-3.5 text-hanko-400" />
            Volumes & Chapters
          </h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {chapters.map((ch) => {
              const pct = ch.page_count
                ? Math.min(100, Math.round(((ch.completed ? ch.page_count : ch.read_page) / ch.page_count) * 100))
                : 0
              return (
                <Link
                  key={ch.id}
                  to={`/read/${ch.id}`}
                  className="group relative flex items-center justify-between overflow-hidden rounded-xl border border-white/[0.06] bg-ink-850 px-4 py-3 transition hover:border-hanko-500/40 hover:bg-ink-800"
                >
                  <div className="min-w-0 flex-1 pr-3">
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
    </main>
  )
}
