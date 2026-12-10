import { useCallback, useEffect, useState } from 'react'
import { api } from '@/lib/api'

/** GET a JSON endpoint now and every `every` ms. */
export function usePoll<T>(path: string, every = 0) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    try { const { data } = await api<T>(path); setData(data); setError(null) } catch (e) { setError((e as Error).message) }
  }, [path])
  useEffect(() => { load(); if (!every) return; const t = setInterval(load, every); return () => clearInterval(t) }, [load, every])
  return { data, error, reload: load }
}
