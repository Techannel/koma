import { useEffect, useState } from 'react'
import { Activity, CheckCircle2, Clock, Loader2, Trash2, XCircle } from 'lucide-react'
import { api } from '../api'
import type { Job } from '../types'

const KIND_LABEL: Record<string, string> = {
  scan: 'Library Scan',
  tag: 'ONNX Tagger',
  download: 'Auto-Fetch Download',
  translate_page: 'AI Translate (Page)',
  translate_chapter: 'AI Translate (Chapter)',
  translate_series: 'AI Translate (Series)',
}

export function JobsPage() {
  const [jobs, setJobs] = useState<Job[]>([])

  const load = async () => {
    try {
      const res = await api.listJobs()
      setJobs(res.jobs)
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    load()
    const id = setInterval(load, 2000)
    return () => clearInterval(id)
  }, [])

  const onClear = async () => {
    await api.clearJobs()
    load()
  }

  const onCancel = async (id: number) => {
    await api.cancelJob(id)
    load()
  }

  return (
    <main className="mx-auto max-w-5xl px-4 pb-20 pt-8 sm:px-6">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-paper-100">
            <Activity className="h-5 w-5 text-hanko-400" />
            Background Queue
          </h1>
          <p className="text-xs text-paper-400">
            Live progress for ONNX tagging, background AI translation, library scans, and chapter downloads.
          </p>
        </div>
        <button
          onClick={onClear}
          className="flex items-center gap-2 rounded-xl border border-white/10 bg-ink-850 px-3.5 py-2 text-xs font-medium text-paper-200 hover:bg-ink-800"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Clear Completed
        </button>
      </div>

      {jobs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/10 bg-ink-900/50 py-16 text-center text-sm text-paper-400">
          Queue is idle — no background jobs right now.
        </div>
      ) : (
        <div className="space-y-2.5">
          {jobs.map((j) => {
            const pct = Math.round((j.progress || 0) * 100)
            return (
              <div
                key={j.id}
                className="rounded-2xl border border-white/[0.07] bg-ink-850 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {j.status === 'running' && <Loader2 className="h-4 w-4 animate-spin text-hanko-400" />}
                      {j.status === 'queued' && <Clock className="h-4 w-4 text-amber-300" />}
                      {j.status === 'done' && <CheckCircle2 className="h-4 w-4 text-emerald-400" />}
                      {(j.status === 'failed' || j.status === 'cancelled') && (
                        <XCircle className="h-4 w-4 text-hanko-400" />
                      )}
                      <span className="rounded-md bg-white/[0.06] px-2 py-0.5 font-mono text-[11px] font-semibold text-paper-200">
                        {KIND_LABEL[j.kind] || j.kind}
                      </span>
                      <span className="font-mono text-[11px] uppercase text-paper-400">{j.status}</span>
                    </div>
                    <div className="mt-1.5 text-sm font-medium text-paper-100">
                      {j.message || `Job #${j.id}`}
                    </div>
                    {j.error ? (
                      <div className="mt-1 font-mono text-xs text-hanko-400">{j.error}</div>
                    ) : null}
                  </div>

                  {(j.status === 'running' || j.status === 'queued') && (
                    <button
                      onClick={() => onCancel(j.id)}
                      className="rounded-lg border border-white/10 px-2.5 py-1 text-xs text-paper-400 hover:border-hanko-500/40 hover:text-hanko-400"
                    >
                      Cancel
                    </button>
                  )}
                </div>

                {(j.status === 'running' || pct > 0) && j.status !== 'done' && (
                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-hanko-600 to-hanko-400 transition-all"
                      style={{ width: `${Math.max(3, pct)}%` }}
                    />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </main>
  )
}
