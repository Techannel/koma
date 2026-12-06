import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom'
import { Navbar } from './components/Navbar'
import { DiscoverPage } from './pages/DiscoverPage'
import { JobsPage } from './pages/JobsPage'
import { LibraryPage } from './pages/LibraryPage'
import { ReaderPage } from './pages/ReaderPage'
import { SeriesPage } from './pages/SeriesPage'
import { SettingsPage } from './pages/SettingsPage'

function AppShell() {
  const { pathname } = useLocation()
  const isReader = pathname.startsWith('/read/')
  return (
    <div className="min-h-screen bg-ink-950 text-paper-100">
      {!isReader && <Navbar />}
      <Routes>
        <Route path="/" element={<LibraryPage />} />
        <Route path="/series/:id" element={<SeriesPage />} />
        <Route path="/read/:chapterId" element={<ReaderPage />} />
        <Route path="/discover" element={<DiscoverPage />} />
        <Route path="/jobs" element={<JobsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Routes>
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AppShell />
    </BrowserRouter>
  )
}
