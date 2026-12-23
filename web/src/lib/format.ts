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
/** Text colour for a usage percentage: neutral until it deserves attention. */
export const toneClass = (p: number) => (p >= 90 ? 'text-red-500' : p >= 75 ? 'text-amber-500' : '')
export const toneBar = (p: number) => (p >= 90 ? 'bg-red-500' : p >= 75 ? 'bg-amber-500' : 'bg-(--viz-1)')
/** Byte rate in decimal units, so chart axis ticks land on round numbers. */
export function fmtRate(v: number): string {
  const u = ['B/s', 'KB/s', 'MB/s', 'GB/s']; let i = 0
  while (v >= 1000 && i < 3) { v /= 1000; i++ }
  return `${v >= 100 || i === 0 || v % 1 === 0 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`
}
export const fmtPct = (v: number, digits = 0) => `${v.toFixed(digits)}%`
export const fmtWhen = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
export function fmtAgo(t: number): string {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000))
  return s < 60 ? 'just now' : `${fmtT(s).split(' ')[0]} ago`
}
