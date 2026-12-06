import { useEffect, useState } from 'react'
import { CheckCircle2, FolderOpen, Languages, Save, Sparkles, TestTube2 } from 'lucide-react'
import { api } from '../api'
import type { Settings } from '../types'

export function SettingsPage() {
  const [cfg, setCfg] = useState<Settings | null>(null)
  const [dirsText, setDirsText] = useState('')
  const [saved, setSaved] = useState(false)
  const [testRes, setTestRes] = useState<{ ok: boolean; msg: string } | null>(null)
  const [retaggingAll, setRetaggingAll] = useState(false)
  const [retagMsg, setRetagMsg] = useState('')

  useEffect(() => {
    api.getSettings().then((s) => {
      setCfg(s)
      setDirsText((s.library_dirs || []).join('\n'))
    })
  }, [])

  if (!cfg) return null

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const dirs = dirsText
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean)
    const updated = await api.putSettings({ ...cfg, library_dirs: dirs })
    setCfg(updated)
    setSaved(true)
    setTimeout(() => setSaved(false), 2500)
  }

  const onTestLlm = async () => {
    setTestRes(null)
    const r = await api.testLlm({
      translate_api_base: cfg.translate_api_base,
      translate_api_key: cfg.translate_api_key,
    })
    if (r.ok) {
      setTestRes({ ok: true, msg: `Connected! Models: ${(r.models || []).join(', ') || 'OK'}` })
    } else {
      setTestRes({ ok: false, msg: r.error || 'Connection failed' })
    }
  }

  const onRetagAll = async () => {
    setRetaggingAll(true)
    setRetagMsg('')
    try {
      const r = await api.tagAll(false)
      setRetagMsg(`Queued ${r.queued} series for full ONNX re-tagging — watch progress in Jobs!`)
    } catch (e) {
      setRetagMsg(e instanceof Error ? e.message : 'Failed to queue re-tag')
    } finally {
      setRetaggingAll(false)
    }
  }

  return (
    <main className="mx-auto max-w-4xl px-4 pb-24 pt-8 sm:px-6">
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-paper-100">Settings</h1>
          <p className="text-xs text-paper-400">
            Universal configuration — works with any local folder, ONNX tagger, or OpenAI-compatible Vision LLM.
          </p>
        </div>
      </div>

      <form onSubmit={save} className="space-y-6">
        {/* Libraries */}
        <section className="rounded-2xl border border-white/[0.07] bg-ink-850 p-6">
          <h2 className="mb-4 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-paper-200">
            <FolderOpen className="h-4 w-4 text-hanko-400" />
            Libraries & Auto-Fetch Storage
          </h2>
          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-paper-400">
                Library Folders (one absolute path per line — each subfolder = 1 series)
              </label>
              <textarea
                rows={3}
                value={dirsText}
                onChange={(e) => setDirsText(e.target.value)}
                placeholder="/path/to/manga"
                className="w-full rounded-xl border border-white/10 bg-ink-950 p-3 font-mono text-xs text-paper-100 focus:border-hanko-500/60 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-paper-400">
                Auto-Fetch Download Directory (leave empty to use first library folder)
              </label>
              <input
                value={cfg.download_dir}
                onChange={(e) => setCfg({ ...cfg, download_dir: e.target.value })}
                placeholder="/path/to/manga"
                className="w-full rounded-xl border border-white/10 bg-ink-950 px-3.5 py-2.5 font-mono text-xs text-paper-100 focus:border-hanko-500/60 focus:outline-none"
              />
            </div>
          </div>
        </section>

        {/* AI Translation */}
        <section className="rounded-2xl border border-white/[0.07] bg-ink-850 p-6">
          <h2 className="mb-4 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-paper-200">
            <Languages className="h-4 w-4 text-hanko-400" />
            AI Manga Translation (OpenAI-Compatible Vision LLM)
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-medium text-paper-400">
                API Base URL (e.g. http://localhost:8081/v1, Ollama, vLLM, OpenRouter)
              </label>
              <div className="flex gap-2">
                <input
                  value={cfg.translate_api_base}
                  onChange={(e) => setCfg({ ...cfg, translate_api_base: e.target.value })}
                  placeholder="http://localhost:8081/v1"
                  className="flex-1 rounded-xl border border-white/10 bg-ink-950 px-3.5 py-2.5 font-mono text-xs text-paper-100 focus:border-hanko-500/60 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={onTestLlm}
                  className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-paper-100 hover:bg-white/10"
                >
                  <TestTube2 className="h-3.5 w-3.5 text-hanko-400" />
                  Test
                </button>
              </div>
              {testRes && (
                <div
                  className={`mt-2 rounded-lg px-3 py-1.5 font-mono text-xs ${
                    testRes.ok ? 'bg-emerald-500/15 text-emerald-300' : 'bg-hanko-500/15 text-hanko-400'
                  }`}
                >
                  {testRes.msg}
                </div>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-paper-400">API Key (optional)</label>
              <input
                type="password"
                value={cfg.translate_api_key}
                onChange={(e) => setCfg({ ...cfg, translate_api_key: e.target.value })}
                placeholder="local or sk-..."
                className="w-full rounded-xl border border-white/10 bg-ink-950 px-3.5 py-2.5 font-mono text-xs text-paper-100 focus:border-hanko-500/60 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-paper-400">
                Model Name (<code className="text-paper-200">auto</code> queries /v1/models)
              </label>
              <input
                value={cfg.translate_model}
                onChange={(e) => setCfg({ ...cfg, translate_model: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-ink-950 px-3.5 py-2.5 font-mono text-xs text-paper-100 focus:border-hanko-500/60 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-paper-400">Target Language</label>
              <input
                value={cfg.translate_target_lang}
                onChange={(e) => setCfg({ ...cfg, translate_target_lang: e.target.value })}
                placeholder="English"
                className="w-full rounded-xl border border-white/10 bg-ink-950 px-3.5 py-2.5 text-xs text-paper-100 focus:border-hanko-500/60 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-paper-400">
                Optional Idle-Check URL (pauses BG translation when LLM is busy)
              </label>
              <input
                value={cfg.translate_idle_check_url}
                onChange={(e) => setCfg({ ...cfg, translate_idle_check_url: e.target.value })}
                placeholder="http://localhost:8081/metrics"
                className="w-full rounded-xl border border-white/10 bg-ink-950 px-3.5 py-2.5 font-mono text-xs text-paper-100 focus:border-hanko-500/60 focus:outline-none"
              />
            </div>
          </div>
        </section>

        {/* ONNX Tagger & Bubble Detector */}
        <section className="rounded-2xl border border-white/[0.07] bg-ink-850 p-6">
          <h2 className="mb-4 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-paper-200">
            <Sparkles className="h-4 w-4 text-amber-300" />
            ONNX Tag Classifier & Speech-Bubble Detector
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-paper-400">
                WD14 / WD-v3 ONNX Hugging Face Repo
              </label>
              <input
                value={cfg.tagger_repo}
                onChange={(e) => setCfg({ ...cfg, tagger_repo: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-ink-950 px-3.5 py-2.5 font-mono text-xs text-paper-100 focus:border-hanko-500/60 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-paper-400">
                Tag Confidence Threshold ({cfg.tagger_threshold})
              </label>
              <input
                type="number"
                step="0.05"
                min="0.1"
                max="0.9"
                value={cfg.tagger_threshold}
                onChange={(e) => setCfg({ ...cfg, tagger_threshold: Number(e.target.value) })}
                className="w-full rounded-xl border border-white/10 bg-ink-950 px-3.5 py-2.5 font-mono text-xs text-paper-100 focus:border-hanko-500/60 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-paper-400">
                Sample Pages per Series (spread across all volumes, 1–40)
              </label>
              <input
                type="number"
                step="1"
                min="1"
                max="40"
                value={cfg.tagger_sample_pages}
                onChange={(e) => setCfg({ ...cfg, tagger_sample_pages: Number(e.target.value) })}
                className="w-full rounded-xl border border-white/10 bg-ink-950 px-3.5 py-2.5 font-mono text-xs text-paper-100 focus:border-hanko-500/60 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-paper-400">
                Bubble Detector ONNX Repo
              </label>
              <input
                value={cfg.bubble_detector_repo}
                onChange={(e) => setCfg({ ...cfg, bubble_detector_repo: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-ink-950 px-3.5 py-2.5 font-mono text-xs text-paper-100 focus:border-hanko-500/60 focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-3 pt-5">
              <input
                id="auto-tag"
                type="checkbox"
                checked={cfg.tagger_auto_run}
                onChange={(e) => setCfg({ ...cfg, tagger_auto_run: e.target.checked })}
                className="h-4 w-4 accent-hanko-500"
              />
              <label htmlFor="auto-tag" className="text-xs text-paper-200">
                Auto-tag new series after library scan
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2 pt-2">
              <button
                type="button"
                onClick={onRetagAll}
                disabled={retaggingAll}
                className="flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-400/10 px-4 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-400/20 disabled:opacity-50"
              >
                <Sparkles className={`h-3.5 w-3.5 ${retaggingAll ? 'animate-spin' : ''}`} />
                {retaggingAll ? 'Queueing...' : 'Re-Tag Entire Library (ONNX)'}
              </button>
              {retagMsg ? <span className="text-xs text-emerald-300">{retagMsg}</span> : null}
            </div>
          </div>
        </section>

        <div className="flex items-center gap-4">
          <button
            type="submit"
            className="flex items-center gap-2 rounded-xl bg-hanko-500 px-6 py-2.5 text-sm font-bold text-white shadow-[0_8px_24px_rgba(255,71,87,0.3)] transition hover:bg-hanko-400"
          >
            <Save className="h-4 w-4" />
            Save Settings
          </button>
          {saved && (
            <span className="flex items-center gap-1.5 text-sm text-emerald-300">
              <CheckCircle2 className="h-4 w-4" /> Saved!
            </span>
          )}
        </div>
      </form>
    </main>
  )
}
