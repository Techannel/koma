export type ReaderMode = 'single' | 'double' | 'webtoon'
export type ReadingDirection = 'rtl' | 'ltr'

export interface TagItem {
  name: string
  category: string
  score?: number
  count?: number
  source?: string
}

export interface Series {
  id: number
  path: string
  title: string
  sort_title: string
  description: string
  author: string
  status: string
  cover_chapter_id: number | null
  chapter_count: number
  rating: 'general' | 'sensitive' | 'questionable' | 'explicit' | string
  reader_mode: ReaderMode | null
  reading_direction: ReadingDirection | null
  cover_offset: boolean | null
  trim_margins?: boolean
  auto_translate: boolean
  tagged_at: number | null
  added_at: number
  updated_at: number
  last_read_at?: number | null
  completed_chapters?: number
  total_pages?: number
  read_pages?: number
  translated_chapters?: number
  tags?: TagItem[]
}

export interface Chapter {
  id: number
  series_id: number
  path: string
  filename: string
  title: string
  sort_key: string
  volume_num: number | null
  chapter_num: number | null
  page_count: number
  file_size: number
  mtime: number
  read_page: number
  completed: number
  last_read_at: number | null
  translated_pages?: number
}

export interface SimilarSeries {
  id: number
  title: string
  chapter_count: number
  rating: string
  similarity: number
}

export interface PageDim {
  w: number
  h: number
}

export interface BubbleTranslation {
  id: number
  x: number
  y: number
  w: number
  h: number
  kind?: string
  original: string
  translation: string
}

export interface PageTranslationResponse {
  exists: boolean
  chapter_id: number
  page_index: number
  target_lang: string
  model?: string
  bubbles: BubbleTranslation[]
  cached?: boolean
}

export interface RemoteSource {
  id: string
  name: string
  langs: string[]
  base_url: string
}

export interface RemoteTag {
  id: string
  name: string
  group: string
}

export interface RemoteVolumeCover {
  id: string
  volume: string | null
  locale: string
  url: string
  full_url: string
}

export interface RemoteCoverCandidate {
  provider: 'mangadex' | 'anilist' | string
  remote_id: string
  title: string
  alt_titles: string[]
  author: string
  description: string
  status: string
  year: number | null
  cover_url: string
  score: number
  supports_volumes: boolean
  volumes?: RemoteVolumeCover[]
}

export interface CoverFetchResult {
  matched?: boolean
  queued?: boolean
  job_id?: number
  series_id?: number
  provider?: string
  matched_title?: string
  series_cover_saved?: boolean
  volume_covers_applied?: number
  total_remote_volumes?: number
}

export interface RemoteSeries {
  source_id: string
  remote_id: string
  title: string
  cover_url: string
  description: string
  author: string
  status: string
  tags: string[]
  year: number | null
  content_rating: string
}

export interface TrackedSource {
  id: number
  source_id: string
  remote_id: string
  title: string
  cover_url: string
  description: string
  lang: string
  series_id: number | null
  auto_download: number
  last_checked_at: number | null
  created_at: number
  downloaded_count: number
}

export interface Job {
  id: number
  kind: string
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
  target_id: number | null
  progress: number
  message: string
  error: string
  created_at: number
  updated_at: number
}

export interface Settings {
  library_dirs: string[]
  download_dir: string
  scan_interval_minutes: number
  tagger_enabled: boolean
  tagger_auto_run: boolean
  tagger_repo: string
  tagger_model_path: string
  tagger_tags_path: string
  tagger_threshold: number
  tagger_sample_pages: number
  bubble_detector_enabled: boolean
  bubble_detector_repo: string
  bubble_detector_file: string
  bubble_detector_threshold: number
  translate_api_base: string
  translate_api_key: string
  translate_model: string
  translate_target_lang: string
  translate_idle_check_url: string
  translate_max_image_px: number
  translate_concurrency: number
  source_update_interval_minutes: number
  source_auto_download: boolean
  source_preferred_langs: string[]
  default_reader_mode: ReaderMode
  default_reading_direction: ReadingDirection
  default_cover_offset: boolean
}
