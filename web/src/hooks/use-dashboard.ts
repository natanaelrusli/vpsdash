import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, AuthError, type DashState } from '@/lib/api'

interface Dash { data: DashState | null; updated: Date | null; refresh: () => Promise<void> }
const Ctx = createContext<Dash | null>(null)

export function DashboardProvider({ onSignedOut, children }: { onSignedOut: () => void; children: ReactNode }) {
  const [data, setData] = useState<DashState | null>(null)
  const [updated, setUpdated] = useState<Date | null>(null)
  const signedOut = useRef(onSignedOut)
  signedOut.current = onSignedOut

  const refresh = useCallback(async () => {
    try {
      const { status, data } = await api<DashState>('/api/state')
      if (status === 200) { setData(data); setUpdated(new Date()) }
    } catch (e) {
      if (e instanceof AuthError) signedOut.current()
    }
  }, [])

  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 5000)
    return () => clearInterval(t)
  }, [refresh])

  return createElement(Ctx.Provider, { value: { data, updated, refresh } }, children)
}

export function useDashboard() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useDashboard must be used inside DashboardProvider')
  return c
}
