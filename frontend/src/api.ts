import type {
  Chapter,
  CoverFetchResult,
  Job,
  PageDim,
  PageTranslationResponse,
  RemoteCoverCandidate,
  RemoteSeries,
  RemoteSource,
  RemoteTag,
  Series,
  Settings,
  SimilarSeries,
  TagItem,
  TrackedSource,
} from './types'

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json() as Promise<T>
}

export const api = {
  health: () =>
    apiFetch<{ status: string; version: string; series: number; chapters: number; active_jobs: number }>('/api/health'),

  listSeries: (params: {
    q?: string
    tags?: string[]
    exclude_tags?: string[]
    rating?: string
    sort?: string
    only_continue?: boolean
  }) => {
    const sp = new URLSearchParams()
    if (params.q) sp.set('q', params.q)
    if (params.tags?.length) sp.set('tags', params.tags.join(','))
    if (params.exclude_tags?.length) sp.set('exclude_tags', params.exclude_tags.join(','))
    if (params.rating) sp.set('rating', params.rating)
    if (params.sort) sp.set('sort', params.sort)
    if (params.only_continue) sp.set('only_continue', 'true')
    return apiFetch<{ items: Series[]; total: number }>(`/api/series?${sp.toString()}`)
  },

  getSeries: (id: number) =>
    apiFetch<{ series: Series; chapters: Chapter[]; tags: TagItem[]; similar: SimilarSeries[] }>(`/api/series/${id}`),

  patchSeries: (id: number, patch: Partial<Series>) =>
    apiFetch<{ series: Series }>(`/api/series/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  getChapter: (id: number) =>
    apiFetch<{
      chapter: Chapter
      series: Series
      pages: PageDim[]
      translated_pages: number[]
      prev_chapter_id: number | null
      next_chapter_id: number | null
      chapter_index: number
      total_chapters: number
    }>(`/api/chapters/${id}`),

  saveProgress: (chapterId: number, read_page: number, completed?: boolean) =>
    apiFetch<{ ok: boolean }>(`/api/chapters/${chapterId}/progress`, {
      method: 'POST',
      body: JSON.stringify({ read_page, completed }),
    }),

  listTags: (q = '', limit = 120) =>
    apiFetch<{ tags: TagItem[] }>(`/api/tags?limit=${limit}&q=${encodeURIComponent(q)}`),

  tagSeries: (id: number) => apiFetch<{ job_id: number }>(`/api/series/${id}/tag`, { method: 'POST' }),

  tagAll: (onlyUntagged = true) =>
    apiFetch<{ queued: number }>(`/api/tags/scan-all?only_untagged=${onlyUntagged}`, { method: 'POST' }),

  scanLibrary: () => apiFetch<{ job_id: number }>('/api/library/scan', { method: 'POST' }),

  getRemoteCovers: (seriesId: number, q = '') =>
    apiFetch<{ query: string; candidates: RemoteCoverCandidate[] }>(
      `/api/series/${seriesId}/remote-covers${q ? `?q=${encodeURIComponent(q)}` : ''}`
    ),

  fetchSeriesCovers: (
    seriesId: number,
    body?: { query?: string; provider?: string; remote_id?: string; cover_url?: string; background?: boolean }
  ) =>
    apiFetch<CoverFetchResult>(`/api/series/${seriesId}/fetch-covers`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),

  resetSeriesCovers: (seriesId: number) =>
    apiFetch<{ ok: boolean; removed: number }>(`/api/series/${seriesId}/cover`, { method: 'DELETE' }),

  fetchAllCovers: () => apiFetch<{ queued: number }>('/api/covers/fetch-all', { method: 'POST' }),

  getTranslation: (chapterId: number, pageIndex: number) =>
    apiFetch<PageTranslationResponse>(`/api/translate/chapters/${chapterId}/pages/${pageIndex}`),

  translatePage: (chapterId: number, pageIndex: number, force = false) =>
    apiFetch<PageTranslationResponse>(`/api/translate/chapters/${chapterId}/pages/${pageIndex}`, {
      method: 'POST',
      body: JSON.stringify({ force }),
    }),

  queueTranslateChapter: (chapterId: number, force = false) =>
    apiFetch<{ job_id: number }>(`/api/translate/chapters/${chapterId}/queue`, {
      method: 'POST',
      body: JSON.stringify({ force }),
    }),

  queueTranslateSeries: (seriesId: number, force = false) =>
    apiFetch<{ job_id: number }>(`/api/translate/series/${seriesId}/queue`, {
      method: 'POST',
      body: JSON.stringify({ force }),
    }),

  listSources: () => apiFetch<{ sources: RemoteSource[] }>('/api/sources'),

  getSourceTags: (sourceId: string) => apiFetch<{ tags: RemoteTag[] }>(`/api/sources/${sourceId}/tags`),

  searchSource: (
    sourceId: string,
    params:
      | string
      | {
          q?: string
          tags?: string[]
          exclude_tags?: string[]
          ratings?: string[]
          status?: string
          sort?: string
          limit?: number
          offset?: number
        } = ''
  ) => {
    const opts = typeof params === 'string' ? { q: params } : params
    const sp = new URLSearchParams()
    if (opts.q) sp.set('q', opts.q)
    if (opts.tags?.length) sp.set('tags', opts.tags.join(','))
    if (opts.exclude_tags?.length) sp.set('exclude_tags', opts.exclude_tags.join(','))
    if (opts.ratings?.length) sp.set('ratings', opts.ratings.join(','))
    if (opts.status) sp.set('status', opts.status)
    if (opts.sort) sp.set('sort', opts.sort)
    if (opts.limit) sp.set('limit', String(opts.limit))
    if (opts.offset) sp.set('offset', String(opts.offset))
    return apiFetch<{ items: RemoteSeries[] }>(`/api/sources/${sourceId}/search?${sp.toString()}`)
  },

  listTracked: () => apiFetch<{ items: TrackedSource[] }>('/api/sources/tracked/list'),

  trackSeries: (body: {
    source_id: string
    remote_id: string
    lang: string
    auto_download: boolean
    download_now: boolean
  }) =>
    apiFetch<{ tracked_id: number; title: string; queued_downloads: number }>('/api/sources/tracked', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  untrackSeries: (trackedId: number) =>
    apiFetch<{ ok: boolean }>(`/api/sources/tracked/${trackedId}`, { method: 'DELETE' }),

  checkTracked: (trackedId?: number) =>
    apiFetch<{ checked: number; queued_downloads: number }>(
      `/api/sources/tracked/check${trackedId ? `?tracked_id=${trackedId}` : ''}`,
      { method: 'POST' }
    ),

  listJobs: () => apiFetch<{ jobs: Job[] }>('/api/jobs'),
  cancelJob: (id: number) => apiFetch<{ ok: boolean }>(`/api/jobs/${id}/cancel`, { method: 'POST' }),
  clearJobs: () => apiFetch<{ ok: boolean }>('/api/jobs/completed', { method: 'DELETE' }),

  getSettings: () => apiFetch<Settings>('/api/settings'),
  putSettings: (patch: Partial<Settings>) =>
    apiFetch<Settings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),

  testLlm: (body: { translate_api_base?: string; translate_api_key?: string }) =>
    apiFetch<{ ok: boolean; models?: string[]; error?: string }>('/api/settings/test-llm', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
}

export const coverUrl = (seriesId: number, v?: number) =>
  v ? `/api/series/${seriesId}/cover?v=${Math.floor(v)}` : `/api/series/${seriesId}/cover`
export const chapterCoverUrl = (chapterId: number, v?: number) =>
  v ? `/api/chapters/${chapterId}/cover?v=${Math.floor(v)}` : `/api/chapters/${chapterId}/cover`
export const pageUrl = (chapterId: number, pageIndex: number, trim = false) =>
  `/api/chapters/${chapterId}/pages/${pageIndex}${trim ? '?trim=1' : ''}`
export const proxyImageUrl = (url: string) =>
  url ? `/api/proxy/image?url=${encodeURIComponent(url)}` : ''
