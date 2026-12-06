import { useState } from 'react'
import type { BubbleTranslation } from '../types'

interface Props {
  bubbles: BubbleTranslation[]
  visible: boolean
}

export function TranslationOverlay({ bubbles, visible }: Props) {
  const [hoveredId, setHoveredId] = useState<number | null>(null)
  if (!visible || !bubbles.length) return null

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {bubbles.map((b) => {
        const area = b.w * b.h
        const chars = Math.max(1, b.translation.length)
        // Heuristic font sizing so translated dialogue fits comfortably inside each detected bubble
        const rawPx = Math.sqrt((area * 120000) / chars)
        const fontSize = Math.max(10, Math.min(18, Math.round(rawPx)))
        const isFree = b.kind === 'text_free'
        const isHovered = hoveredId === b.id

        return (
          <div
            key={b.id}
            onMouseEnter={() => setHoveredId(b.id)}
            onMouseLeave={() => setHoveredId(null)}
            onClick={(e) => {
              e.stopPropagation()
              setHoveredId((cur) => (cur === b.id ? null : b.id))
            }}
            style={{
              left: `${b.x * 100}%`,
              top: `${b.y * 100}%`,
              width: `${b.w * 100}%`,
              height: `${b.h * 100}%`,
            }}
            className={`pointer-events-auto absolute flex cursor-pointer items-center justify-center p-1.5 text-center transition-all ${
              isFree
                ? 'rounded-lg bg-ink-950/90 text-paper-100 ring-1 ring-white/20 backdrop-blur-sm'
                : 'rounded-[38%] bg-[#fcfbf7]/95 text-[#111116] shadow-[0_2px_10px_rgba(0,0,0,0.35)] ring-1 ring-black/15'
            }`}
          >
            <span
              style={{ fontSize: `${fontSize}px`, lineHeight: 1.18 }}
              className="select-text font-semibold tracking-tight break-words"
            >
              {b.translation}
            </span>

            {isHovered && b.original ? (
              <div className="absolute -top-2 left-1/2 z-50 w-max max-w-[260px] -translate-x-1/2 -translate-y-full rounded-xl border border-white/15 bg-ink-950/95 px-3 py-2 text-left text-xs text-paper-100 shadow-2xl backdrop-blur-md">
                <div className="mb-0.5 font-mono text-[10px] uppercase tracking-wider text-hanko-400">
                  Original #{b.id}
                </div>
                <div className="leading-snug text-paper-200">{b.original}</div>
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
