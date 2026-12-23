import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'

/** GET a JSON endpoint now and every `every` ms. Pauses while the tab is hidden and catches up when it returns. */
export function usePoll<T>(path: string, every = 0) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)
  const load = useCallback(async () => {
    const mine = ++seq.current // ignore answers that arrive after a newer request
    try { const { status, data } = await api<T & { error?: string }>(path); if (mine !== seq.current) return; if (status >= 400) setError(data.error || `Request failed (${status})`); else { setData(data); setError(null) } } catch (e) { if (mine === seq.current) setError((e as Error).message) }
  }, [path])
  useEffect(() => {
    load(); if (!every) return
    const t = setInterval(() => { if (!document.hidden) load() }, every)
    const onShow = () => { if (!document.hidden) load() }
    document.addEventListener('visibilitychange', onShow)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onShow) }
  }, [load, every])
  return { data, error, reload: load }
}
