export function fmtB(n: number | null | undefined, tight = false): string {
  if (n == null) return '—'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < 4) { n /= 1024; i++ }
  return n.toFixed(n >= 100 || i === 0 ? 0 : 1) + (tight ? '' : ' ') + u[i]
}
export function fmtT(s: number | null | undefined): string {
  if (s == null) return '—'
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60)
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m` : `${s}s`
}
export const isHealthy = (h: { status: number } | null) => !!h && h.status >= 200 && h.status < 400
export const toneClass = (p: number) => (p >= 90 ? 'text-red-500' : p >= 75 ? 'text-amber-500' : 'text-primary')
export const toneColor = (p: number) => (p >= 90 ? '#ef4444' : p >= 75 ? '#f59e0b' : '#5b8def')
