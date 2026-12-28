import { lazy, useEffect, useState } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Login } from '@/components/login'
import { AppShell } from '@/components/app-shell'
import { needsAttention } from '@/components/status-banner'
import { DashboardProvider, useDashboard } from '@/hooks/use-dashboard'
import { api } from '@/lib/api'
import Overview from '@/pages/overview'

// Every page except the overview loads on demand, so the first paint doesn't wait for the terminal emulator and friends.
const Metrics = lazy(() => import('@/pages/metrics'))
const Services = lazy(() => import('@/pages/services'))
const Processes = lazy(() => import('@/pages/processes'))
const Logs = lazy(() => import('@/pages/logs'))
const Alerts = lazy(() => import('@/pages/alerts'))
const Domains = lazy(() => import('@/pages/domains'))
const Security = lazy(() => import('@/pages/security'))
const Apps = lazy(() => import('@/pages/apps'))
const Projects = lazy(() => import('@/pages/projects'))
const TerminalPage = lazy(() => import('@/pages/terminal'))
const Tasks = lazy(() => import('@/pages/tasks'))
const Bandwidth = lazy(() => import('@/pages/bandwidth'))
const ActivityPage = lazy(() => import('@/pages/activity'))

type Auth = 'checking' | 'in' | 'out'

function TitleSync() {
  const { data } = useDashboard()
  useEffect(() => { const n = data?.services.filter(needsAttention).length ?? 0; document.title = (n ? `(${n}) ` : '') + 'Kuro' }, [data])
  return null
}

export default function App() {
  const [auth, setAuth] = useState<Auth>('checking')
  useEffect(() => { fetch('/api/state', { credentials: 'same-origin' }).then((r) => setAuth(r.status === 200 ? 'in' : 'out')).catch(() => setAuth('out')) }, [])

  if (auth === 'checking') return null
  if (auth === 'out') return (<><Login onSuccess={() => setAuth('in')} /><Toaster /></>)

  const signOut = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); setAuth('out') }
  return (
    <TooltipProvider>
      <DashboardProvider onSignedOut={() => setAuth('out')}>
        <TitleSync />
        <BrowserRouter>
          <Routes>
            <Route element={<AppShell onSignOut={signOut} />}>
              <Route index element={<Overview />} />
              <Route path="metrics" element={<Metrics />} />
              <Route path="logs" element={<Logs />} />
              <Route path="services" element={<Services />} />
              <Route path="processes" element={<Processes />} />
              <Route path="alerts" element={<Alerts />} />
              <Route path="domains" element={<Domains />} />
              <Route path="bandwidth" element={<Bandwidth />} />
              <Route path="security" element={<Security />} />
              <Route path="apps" element={<Apps />} />
              <Route path="projects" element={<Projects />} />
              <Route path="terminal" element={<TerminalPage />} />
              <Route path="tasks" element={<Tasks />} />
              <Route path="activity" element={<ActivityPage />} />
              <Route path="*" element={null} />
            </Route>
          </Routes>
        </BrowserRouter>
      </DashboardProvider>
      <Toaster />
    </TooltipProvider>
  )
}
