import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Activity, BookOpen, Compass, RefreshCw, Settings as SettingsIcon } from 'lucide-react'
import { api } from '../api'

export function Navbar() {
  const { pathname } = useLocation()
  const [activeJobs, setActiveJobs] = useState(0)
  const [scanning, setScanning] = useState(false)

  useEffect(() => {
    let alive = true
    const poll = async () => {
      try {
        const h = await api.health()
        if (alive) setActiveJobs(h.active_jobs)
      } catch {
        // ignore transient network errors
      }
    }
    poll()
    const id = setInterval(poll, 4000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])

  const onScan = async () => {
    setScanning(true)
    try {
      await api.scanLibrary()
      setActiveJobs((n) => n + 1)
    } finally {
      setTimeout(() => setScanning(false), 700)
    }
  }

  const nav = [
    { to: '/', label: 'Library', icon: BookOpen, active: pathname === '/' || pathname.startsWith('/series') },
    { to: '/discover', label: 'Discover', icon: Compass, active: pathname.startsWith('/discover') },
    { to: '/jobs', label: 'Queue', icon: Activity, active: pathname.startsWith('/jobs'), badge: activeJobs },
    { to: '/settings', label: 'Settings', icon: SettingsIcon, active: pathname.startsWith('/settings') },
  ]

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.06] glass-bar">
      <div className="mx-auto flex h-16 max-w-[1680px] items-center justify-between px-4 sm:px-6">
        <Link to="/" className="group flex items-center gap-3">
          <div className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-hanko-500/40 bg-hanko-500/10 shadow-[0_0_24px_rgba(255,71,87,0.18)] transition group-hover:border-hanko-400">
            <span className="font-bold tracking-tighter text-hanko-400 text-sm">コマ</span>
          </div>
          <div className="leading-none">
            <span className="text-lg font-extrabold tracking-tight text-paper-100">Koma</span>
            <span className="ml-2 hidden rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-paper-400 sm:inline">
              MANGA
            </span>
          </div>
        </Link>

        <nav className="flex items-center gap-1 rounded-2xl border border-white/[0.07] bg-ink-900/90 p-1">
          {nav.map((item) => {
            const Icon = item.icon
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`relative flex items-center gap-2 rounded-xl px-3.5 py-1.5 text-sm font-medium transition ${
                  item.active
                    ? 'bg-white/[0.1] text-paper-100 shadow-sm'
                    : 'text-paper-400 hover:bg-white/[0.04] hover:text-paper-100'
                }`}
              >
                <Icon className={`h-4 w-4 ${item.active ? 'text-hanko-400' : ''}`} />
                <span className="hidden sm:inline">{item.label}</span>
                {item.badge ? (
                  <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-hanko-500 px-1.5 font-mono text-[10px] font-bold text-white">
                    {item.badge}
                  </span>
                ) : null}
              </Link>
            )
          })}
        </nav>

        <button
          onClick={onScan}
          title="Scan library folders"
          className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-xs font-medium text-paper-200 transition hover:border-white/20 hover:bg-white/[0.07]"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-hanko-400 ${scanning ? 'animate-spin' : ''}`} />
          <span className="hidden md:inline">Scan</span>
        </button>
      </div>
    </header>
  )
}
