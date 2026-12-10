import { useEffect, useState } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Login } from '@/components/login'
import { AppShell } from '@/components/app-shell'
import { isDown } from '@/components/status-banner'
import { DashboardProvider, useDashboard } from '@/hooks/use-dashboard'
import { api } from '@/lib/api'
import Overview from '@/pages/overview'
import Services from '@/pages/services'
import Processes from '@/pages/processes'
import Alerts from '@/pages/alerts'
import Domains from '@/pages/domains'
import Security from '@/pages/security'
import Projects from '@/pages/projects'
import TerminalPage from '@/pages/terminal'
import Tasks from '@/pages/tasks'
import Bandwidth from '@/pages/bandwidth'
import ActivityPage from '@/pages/activity'

type Auth = 'checking' | 'in' | 'out'

function TitleSync() {
  const { data } = useDashboard()
  useEffect(() => { const n = data?.services.filter(isDown).length ?? 0; document.title = (n ? `(${n}) ` : '') + 'Kuro' }, [data])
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
              <Route path="services" element={<Services />} />
              <Route path="processes" element={<Processes />} />
              <Route path="alerts" element={<Alerts />} />
              <Route path="domains" element={<Domains />} />
              <Route path="bandwidth" element={<Bandwidth />} />
              <Route path="security" element={<Security />} />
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
