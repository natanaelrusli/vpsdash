import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, AuthError, type DashState } from '@/lib/api'

interface Dash { data: DashState | null; offline: boolean; updated: Date | null; refresh: () => Promise<void> }
const Ctx = createContext<Dash | null>(null)

export function DashboardProvider({ onSignedOut, children }: { onSignedOut: () => void; children: ReactNode }) {
  const [data, setData] = useState<DashState | null>(null)
  const [updated, setUpdated] = useState<Date | null>(null)
  const [offline, setOffline] = useState(false)
  const signedOut = useRef(onSignedOut)
  signedOut.current = onSignedOut

  const refresh = useCallback(async () => {
    try {
      const { status, data } = await api<DashState>('/api/state', { signal: AbortSignal.timeout(12000) })
      if (status === 200) { setData(data); setUpdated(new Date()) }
      setOffline(status !== 200)
    } catch (e) {
      if (e instanceof AuthError) signedOut.current(); else setOffline(true)
    }
  }, [])

  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 5000)
    return () => clearInterval(t)
  }, [refresh])

  return createElement(Ctx.Provider, { value: { data, offline, updated, refresh } }, children)
}

export function useDashboard() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useDashboard must be used inside DashboardProvider')
  return c
}
