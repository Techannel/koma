import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Crop,
  Eye,
  EyeOff,
  Languages,
  Loader2,
  Maximize,
  Rows3,
  Square,
} from 'lucide-react'
import { api, pageUrl } from '../api'
import { TranslationOverlay } from '../components/TranslationOverlay'
import type {
  BubbleTranslation,
  Chapter,
  PageDim,
  ReaderMode,
  ReadingDirection,
  Series,
} from '../types'

interface Spread {
  pages: number[]
}

function buildSpreads(dims: PageDim[], mode: ReaderMode, coverOffset: boolean): Spread[] {
  const n = dims.length
  if (n === 0) return []
  if (mode !== 'double') {
    return Array.from({ length: n }, (_, i) => ({ pages: [i] }))
  }
  const spreads: Spread[] = []
  let i = 0
  if (coverOffset && n > 0) {
    spreads.push({ pages: [0] })
    i = 1
  }
  while (i < n) {
    const cur = dims[i]
    const isWide = cur && cur.w > cur.h * 1.12
    if (isWide || i + 1 >= n) {
      spreads.push({ pages: [i] })
      i += 1
      continue
    }
    const nxt = dims[i + 1]
    const nextWide = nxt && nxt.w > nxt.h * 1.12
    if (nextWide) {
      spreads.push({ pages: [i] })
      i += 1
    } else {
      spreads.push({ pages: [i, i + 1] })
      i += 2
    }
  }
  return spreads
}

export function ReaderPage() {
  const { chapterId } = useParams()
  const navigate = useNavigate()
  const cid = Number(chapterId)

  const [chapter, setChapter] = useState<Chapter | null>(null)
  const [series, setSeries] = useState<Series | null>(null)
  const [dims, setDims] = useState<PageDim[]>([])
  const [prevCh, setPrevCh] = useState<number | null>(null)
  const [nextCh, setNextCh] = useState<number | null>(null)

  const [mode, setMode] = useState<ReaderMode>('double')
  const [dir, setDir] = useState<ReadingDirection>('rtl')
  const [coverOffset, setCoverOffset] = useState(true)
  const [trimMargins, setTrimMargins] = useState(false)
  const [pageIdx, setPageIdx] = useState(0)
  const [hudVisible, setHudVisible] = useState(true)

  // Translation overlay state
  const [showOverlay, setShowOverlay] = useState(true)
  const [translations, setTranslations] = useState<Record<number, BubbleTranslation[]>>({})
  const [translatingPages, setTranslatingPages] = useState<Record<number, boolean>>({})
  const [statusMsg, setStatusMsg] = useState('')

  const saveTimer = useRef<number | null>(null)

  // Load chapter metadata & defaults
  useEffect(() => {
    let alive = true
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    setChapter(null)
    setDims([])
    setPageIdx(0)
    setTranslations({})
    setTranslatingPages({})
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    Promise.all([api.getChapter(cid), api.getSettings()]).then(([data, settings]) => {
      if (!alive) return
      setChapter(data.chapter)
      setSeries(data.series)
      setDims(data.pages)
      setPrevCh(data.prev_chapter_id)
      setNextCh(data.next_chapter_id)
      setMode((data.series.reader_mode || settings.default_reader_mode || 'double') as ReaderMode)
      setDir((data.series.reading_direction || settings.default_reading_direction || 'rtl') as ReadingDirection)
      setCoverOffset(
        data.series.cover_offset !== null && data.series.cover_offset !== undefined
          ? Boolean(data.series.cover_offset)
          : Boolean(settings.default_cover_offset)
      )
      setTrimMargins(Boolean(data.series.trim_margins))
      const resumePage = data.chapter.completed ? 0 : data.chapter.read_page || 0
      setPageIdx(Math.max(0, Math.min(Math.max(0, data.pages.length - 1), resumePage)))
      requestAnimationFrame(() => window.scrollTo({ top: 0, left: 0, behavior: 'auto' }))

      // Pre-fetch cached translations for already translated pages
      for (const p of data.translated_pages || []) {
        api.getTranslation(cid, p).then((tr) => {
          if (alive && tr.exists) {
            setTranslations((prev) => ({ ...prev, [p]: tr.bubbles }))
          }
        })
      }
    })
    return () => {
      alive = false
    }
  }, [cid])

  const spreads = useMemo(() => buildSpreads(dims, mode, coverOffset), [dims, mode, coverOffset])

  const spreadIndex = useMemo(() => {
    const idx = spreads.findIndex((sp) => sp.pages.includes(pageIdx))
    return idx >= 0 ? idx : 0
  }, [spreads, pageIdx])

  const currentSpread = spreads[spreadIndex] || { pages: [0] }

  // Preload next 6 pages for zero-lag page flipping
  useEffect(() => {
    if (!chapter || !dims.length) return
    for (let offset = 1; offset <= 6; offset++) {
      const p = pageIdx + offset
      if (p < dims.length) {
        const img = new Image()
        img.src = pageUrl(cid, p, trimMargins)
      }
    }
  }, [cid, chapter, dims.length, pageIdx, trimMargins])

  // Debounced progress persistence
  useEffect(() => {
    if (!chapter || !dims.length) return
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      const lastVisible = currentSpread.pages[currentSpread.pages.length - 1] ?? pageIdx
      api.saveProgress(cid, lastVisible).catch(() => {})
    }, 500)
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current)
    }
  }, [cid, chapter, dims.length, pageIdx, currentSpread])

  const goForward = useCallback(() => {
    if (spreadIndex + 1 < spreads.length) {
      setPageIdx(spreads[spreadIndex + 1].pages[0])
    } else if (nextCh) {
      navigate(`/read/${nextCh}`)
    }
  }, [spreadIndex, spreads, nextCh, navigate])

  const goBack = useCallback(() => {
    if (spreadIndex > 0) {
      setPageIdx(spreads[spreadIndex - 1].pages[0])
    } else if (prevCh) {
      navigate(`/read/${prevCh}`)
    }
  }, [spreadIndex, spreads, prevCh, navigate])

  const persistPref = (patch: Partial<Series>) => {
    if (series) {
      api.patchSeries(series.id, patch).catch(() => {})
    }
  }

  const translateVisiblePages = useCallback(
    async (force = false) => {
      const targets = mode === 'webtoon' ? [pageIdx] : currentSpread.pages
      setShowOverlay(true)
      for (const p of targets) {
        if (!force && translations[p]) continue
        setTranslatingPages((prev) => ({ ...prev, [p]: true }))
        try {
          const res = await api.translatePage(cid, p, force)
          setTranslations((prev) => ({ ...prev, [p]: res.bubbles }))
        } catch (err) {
          setStatusMsg(err instanceof Error ? err.message : 'Translation failed')
          setTimeout(() => setStatusMsg(''), 4000)
        } finally {
          setTranslatingPages((prev) => ({ ...prev, [p]: false }))
        }
      }
    },
    [cid, mode, pageIdx, currentSpread.pages, translations]
  )

  const queueWholeChapterTranslation = async () => {
    await api.queueTranslateChapter(cid)
    setStatusMsg('Queued entire chapter for background AI translation!')
    setTimeout(() => setStatusMsg(''), 3500)
  }

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.key === 'ArrowRight') {
        if (mode !== 'webtoon') {
          e.preventDefault()
          dir === 'rtl' ? goBack() : goForward()
        }
      } else if (e.key === 'ArrowLeft') {
        if (mode !== 'webtoon') {
          e.preventDefault()
          dir === 'rtl' ? goForward() : goBack()
        }
      } else if (e.key === ' ') {
        if (mode !== 'webtoon') {
          e.preventDefault()
          goForward()
        }
      } else if (e.key.toLowerCase() === 'd') {
        setMode('double')
        persistPref({ reader_mode: 'double' })
      } else if (e.key.toLowerCase() === 's') {
        setMode('single')
        persistPref({ reader_mode: 'single' })
      } else if (e.key.toLowerCase() === 'w') {
        setMode('webtoon')
        persistPref({ reader_mode: 'webtoon' })
      } else if (e.key.toLowerCase() === 'r') {
        setDir((prev) => {
          const nd: ReadingDirection = prev === 'rtl' ? 'ltr' : 'rtl'
          persistPref({ reading_direction: nd })
          setStatusMsg(nd === 'rtl' ? 'Reading direction: Right-to-Left (← RTL)' : 'Reading direction: Left-to-Right (LTR →)')
          setTimeout(() => setStatusMsg(''), 2200)
          return nd
        })
      } else if (e.key.toLowerCase() === 'c') {
        setCoverOffset((v) => {
          persistPref({ cover_offset: !v })
          return !v
        })
      } else if (e.key.toLowerCase() === 'm') {
        setTrimMargins((v) => {
          const nv = !v
          persistPref({ trim_margins: nv })
          setStatusMsg(nv ? 'Auto-Trim Margins: ON' : 'Auto-Trim Margins: OFF')
          setTimeout(() => setStatusMsg(''), 2000)
          return nv
        })
      } else if (e.key.toLowerCase() === 't') {
        const anyCached = currentSpread.pages.some((p) => translations[p])
        if (!anyCached) {
          translateVisiblePages(false)
        } else {
          setShowOverlay((v) => !v)
        }
      } else if (e.key.toLowerCase() === 'f') {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
        else document.documentElement.requestFullscreen().catch(() => {})
      } else if (e.key === 'Escape' && series) {
        navigate(`/series/${series.id}`)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mode, dir, goBack, goForward, series, navigate, currentSpread.pages, translations, translateVisiblePages])

  if (!chapter || !series) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#050507]">
        <Loader2 className="h-8 w-8 animate-spin text-hanko-500" />
      </div>
    )
  }

  const orderedPages =
    mode === 'double' && dir === 'rtl' && currentSpread.pages.length === 2
      ? [currentSpread.pages[1], currentSpread.pages[0]]
      : currentSpread.pages

  const isTranslatingNow = currentSpread.pages.some((p) => translatingPages[p])

  return (
    <div className="relative min-h-screen select-none bg-[#050507] text-paper-100">
      {/* Floating Top HUD */}
      <div
        className={`fixed inset-x-0 top-0 z-40 transition-all duration-200 ${
          hudVisible ? 'translate-y-0 opacity-100' : '-translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="glass-bar flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              to={`/series/${series.id}`}
              className="rounded-xl border border-white/10 bg-white/[0.05] p-2 text-paper-200 transition hover:bg-white/10 hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div className="min-w-0">
              <div className="truncate text-sm font-bold text-paper-100">{series.title}</div>
              <div className="truncate font-mono text-[11px] text-paper-400">
                {chapter.title} · p.{pageIdx + 1}/{dims.length}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Mode switcher */}
            <div className="flex items-center rounded-xl border border-white/10 bg-ink-950/70 p-0.5">
              {(
                [
                  ['double', Columns2, '2-Page (D)'],
                  ['single', Square, 'Single (S)'],
                  ['webtoon', Rows3, 'Webtoon (W)'],
                ] as const
              ).map(([m, Icon, tip]) => (
                <button
                  key={m}
                  title={tip}
                  onClick={() => {
                    setMode(m)
                    persistPref({ reader_mode: m })
                  }}
                  className={`rounded-lg p-1.5 transition ${
                    mode === m ? 'bg-hanko-500 text-white' : 'text-paper-400 hover:text-paper-100'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </button>
              ))}
            </div>

            {mode !== 'webtoon' && (
              <div
                title="Reading Direction (R)"
                className="flex items-center rounded-xl border border-white/10 bg-ink-950/70 p-0.5 font-mono text-[11px] font-semibold"
              >
                <button
                  onClick={() => {
                    setDir('rtl')
                    persistPref({ reading_direction: 'rtl' })
                    setStatusMsg('Reading direction: Right-to-Left (← RTL)')
                    setTimeout(() => setStatusMsg(''), 2000)
                  }}
                  title="Right-to-Left (Manga)"
                  className={`rounded-lg px-2 py-1 transition ${
                    dir === 'rtl' ? 'bg-white/15 text-paper-100' : 'text-paper-400 hover:text-paper-200'
                  }`}
                >
                  ← RTL
                </button>
                <button
                  onClick={() => {
                    setDir('ltr')
                    persistPref({ reading_direction: 'ltr' })
                    setStatusMsg('Reading direction: Left-to-Right (LTR →)')
                    setTimeout(() => setStatusMsg(''), 2000)
                  }}
                  title="Left-to-Right (Comic / Western)"
                  className={`rounded-lg px-2 py-1 transition ${
                    dir === 'ltr' ? 'bg-white/15 text-paper-100' : 'text-paper-400 hover:text-paper-200'
                  }`}
                >
                  LTR →
                </button>
              </div>
            )}

            {mode === 'double' && (
              <button
                title="Cover offset (C)"
                onClick={() => {
                  const nc = !coverOffset
                  setCoverOffset(nc)
                  persistPref({ cover_offset: nc })
                }}
                className={`rounded-xl border px-2.5 py-1.5 text-xs font-medium ${
                  coverOffset
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-white/10 bg-white/[0.05] text-paper-400'
                }`}
              >
                Offset
              </button>
            )}

            <button
              title="Auto-Trim White/Black Margins (M)"
              onClick={() => {
                const nt = !trimMargins
                setTrimMargins(nt)
                persistPref({ trim_margins: nt })
                setStatusMsg(nt ? 'Auto-Trim Margins: ON' : 'Auto-Trim Margins: OFF')
                setTimeout(() => setStatusMsg(''), 2000)
              }}
              className={`flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                trimMargins
                  ? 'border-sky-400/40 bg-sky-500/15 text-sky-300'
                  : 'border-white/10 bg-white/[0.05] text-paper-400 hover:text-paper-200'
              }`}
            >
              <Crop className="h-3.5 w-3.5" />
              <span>Trim</span>
            </button>

            {/* AI Translation controls */}
            <button
              onClick={() => translateVisiblePages(false)}
              disabled={isTranslatingNow}
              title="Translate current page(s) (T)"
              className="flex items-center gap-1.5 rounded-xl border border-hanko-500/40 bg-hanko-500/15 px-3 py-1.5 text-xs font-semibold text-hanko-300 transition hover:bg-hanko-500/25 disabled:opacity-60"
            >
              {isTranslatingNow ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Languages className="h-3.5 w-3.5" />
              )}
              <span>{isTranslatingNow ? 'Translating...' : 'Translate'}</span>
            </button>

            <button
              onClick={() => setShowOverlay((v) => !v)}
              title="Toggle translated overlay (T)"
              className="rounded-xl border border-white/10 bg-white/[0.05] p-2 text-paper-200 hover:bg-white/10"
            >
              {showOverlay ? <Eye className="h-4 w-4 text-emerald-400" /> : <EyeOff className="h-4 w-4" />}
            </button>

            <button
              onClick={queueWholeChapterTranslation}
              title="Queue entire chapter for background translation"
              className="hidden rounded-xl border border-white/10 bg-white/[0.05] px-2.5 py-1.5 text-xs text-paper-300 hover:bg-white/10 md:inline-flex"
            >
              BG Chapter
            </button>

            <button
              onClick={() => {
                if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
                else document.documentElement.requestFullscreen().catch(() => {})
              }}
              title="Fullscreen (F)"
              className="rounded-xl border border-white/10 bg-white/[0.05] p-2 text-paper-200 hover:bg-white/10"
            >
              <Maximize className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Status Toast */}
      {statusMsg && (
        <div className="fixed left-1/2 top-16 z-50 -translate-x-1/2 rounded-xl border border-hanko-500/40 bg-ink-950/95 px-4 py-2 text-xs font-medium text-paper-100 shadow-2xl backdrop-blur-md">
          {statusMsg}
        </div>
      )}

      {/* READER CANVAS */}
      {mode === 'webtoon' ? (
        <div
          onClick={() => setHudVisible((v) => !v)}
          className="mx-auto flex max-w-[900px] flex-col items-center pb-24 pt-12"
        >
          {dims.map((_, idx) => (
            <div
              key={idx}
              className="relative w-full"
              onMouseEnter={() => setPageIdx(idx)}
            >
              <img
                src={pageUrl(cid, idx, trimMargins)}
                alt={`Page ${idx + 1}`}
                loading="lazy"
                className="block w-full h-auto"
              />
              <TranslationOverlay bubbles={translations[idx] || []} visible={showOverlay} />
            </div>
          ))}
          <div className="mt-8 flex items-center gap-4">
            {prevCh && (
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  navigate(`/read/${prevCh}`)
                }}
                className="rounded-xl border border-white/15 bg-ink-850 px-5 py-2.5 text-sm font-semibold text-paper-200 hover:bg-ink-800"
              >
                Previous Chapter
              </button>
            )}
            {nextCh && (
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  navigate(`/read/${nextCh}`)
                }}
                className="rounded-xl bg-hanko-500 px-6 py-2.5 text-sm font-bold text-white hover:bg-hanko-400"
              >
                Next Chapter →
              </button>
            )}
          </div>
        </div>
      ) : (
        <div
          className="relative flex h-screen w-screen items-center justify-center overflow-hidden"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            const relX = (e.clientX - rect.left) / rect.width
            if (relX < 0.28) {
              dir === 'rtl' ? goForward() : goBack()
            } else if (relX > 0.72) {
              dir === 'rtl' ? goBack() : goForward()
            } else {
              setHudVisible((v) => !v)
            }
          }}
        >
          <div className={`flex h-full max-h-screen items-center justify-center px-1 ${trimMargins ? 'gap-0' : 'gap-0.5'}`}>
            {orderedPages.map((p) => (
              <div key={p} className="relative flex h-full items-center justify-center">
                <img
                  src={pageUrl(cid, p, trimMargins)}
                  alt={`Page ${p + 1}`}
                  className="max-h-screen w-auto max-w-full object-contain"
                />
                <TranslationOverlay bubbles={translations[p] || []} visible={showOverlay} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Floating Bottom Scrubber HUD */}
      {mode !== 'webtoon' && (
        <div
          className={`fixed inset-x-0 bottom-0 z-40 transition-all duration-200 ${
            hudVisible ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0 pointer-events-none'
          }`}
        >
          <div className="glass-bar mx-auto mb-3 flex max-w-3xl items-center gap-3 rounded-2xl border border-white/[0.09] px-4 py-2.5 shadow-2xl">
            <button
              onClick={dir === 'rtl' ? goForward : goBack}
              className="rounded-lg p-1.5 text-paper-200 hover:bg-white/10"
              title="Left"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(0, dims.length - 1)}
              value={pageIdx}
              onChange={(e) => setPageIdx(Number(e.target.value))}
              style={{ direction: dir }}
              className="h-1.5 flex-1 cursor-pointer accent-hanko-500"
            />
            <span className="w-20 text-center font-mono text-xs text-paper-300">
              {currentSpread.pages.map((p) => p + 1).join('–')} / {dims.length}
            </span>
            <button
              onClick={dir === 'rtl' ? goBack : goForward}
              className="rounded-lg p-1.5 text-paper-200 hover:bg-white/10"
              title="Right"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
