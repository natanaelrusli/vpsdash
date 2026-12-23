import { useMemo, useState } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, ExternalLink, Lock, Search, XCircle } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { TimeChart } from '@/components/viz/time-chart'
import { usePoll } from '@/hooks/use-poll'
import { cn } from '@/lib/utils'

interface Bar { t: number; n: number; up: number; ms: number | null }
interface Monitor {
  host: string; tls: boolean; checked: boolean; ok?: boolean; ms?: number | null; at?: number; since?: number; first?: number
  uptime?: { h24: number | null; d7: number | null; d30: number | null }
  response?: { avg: number | null; min: number | null; max: number | null }
  bars?: Bar[]; days?: { t: number; n: number; up: number }[]; rs?: { t: number; ms: number | null }[]
  incidents?: { start: number; end: number | null; reason: string; duration: number }[]; incidents24h?: number
}
export interface UptimeData { monitors: Monitor[]; interval: number; totals: { up: number; down: number; pending: number; h24: number | null; d7: number | null; d30: number | null; incidents24h: number } }

export const pct = (v: number | null | undefined) => (v == null ? '—' : `${v % 1 === 0 ? v.toFixed(0) : v.toFixed(v >= 99.9 ? 3 : 2)}%`)
const dur = (ms: number) => { const s = Math.round(ms / 1000); if (s < 60) return `${s}s`; const m = Math.floor(s / 60); if (m < 60) return `${m}m ${s % 60}s`; const h = Math.floor(m / 60); if (h < 48) return `${h}h ${m % 60}m`; return `${Math.floor(h / 24)}d ${h % 24}h` }
const when = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const tone = (v: number | null | undefined) => (v == null ? '' : v >= 99.9 ? 'text-emerald-500' : v >= 99 ? 'text-amber-500' : 'text-red-500')

/** Status history: one thin bar per slot. Colour is never the only cue — the tooltip spells the state out. */
export function Bars({ bars, className, height = 28, label }: { bars: { key: number; state: 'up' | 'down' | 'partial' | 'none'; tip: string }[]; className?: string; height?: number; label: string }) {
  const [h, setH] = useState<number | null>(null)
  const fill = { up: 'bg-emerald-500', down: 'bg-red-500', partial: 'bg-amber-500', none: 'bg-muted-foreground/20' } as const
  return (
    <div className={cn('relative', className)} onMouseLeave={() => setH(null)}>
      <div className="flex items-stretch gap-[2px]" style={{ height }} role="img" aria-label={label}>
        {bars.map((b, i) => <div key={b.key} onMouseEnter={() => setH(i)} className={cn('min-w-0 flex-1 rounded-[2px] transition-opacity', fill[b.state], h != null && h !== i && 'opacity-60')} />)}
      </div>
      {h != null && <div className="pointer-events-none absolute -top-9 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-[11px] text-popover-foreground shadow-md" style={{ left: `${Math.min(92, Math.max(8, ((h + 0.5) / bars.length) * 100))}%` }}>{bars[h].tip}</div>}
    </div>
  )
}
export const halfHourBars = (m: Monitor) => (m.bars ?? []).map((b) => ({ key: b.t, state: (b.n === 0 ? 'none' : b.up === b.n ? 'up' : b.up === 0 ? 'down' : 'partial') as 'up' | 'down' | 'partial' | 'none', tip: `${new Date(b.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${b.n === 0 ? 'no data' : b.up === b.n ? `up${b.ms != null ? ` · ${b.ms} ms` : ''}` : b.up === 0 ? 'down' : `${Math.round((100 * b.up) / b.n)}% up`}` }))

function Spark({ m }: { m: Monitor }) {
  const v = (m.bars ?? []).map((b) => b.ms); const nums = v.filter((x): x is number => x != null)
  if (nums.length < 2) return <div className="h-7 w-28" />
  const max = Math.max(...nums), W = 112, H = 28
  const pts = v.map((x, i) => (x == null ? null : [(i / (v.length - 1)) * W, H - 3 - (x / max) * (H - 8)] as const))
  let d = '', open = false; for (const p of pts) { if (!p) { open = false; continue } d += `${open ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`; open = true }
  return <svg width={W} height={H} aria-hidden className="shrink-0 text-muted-foreground"><path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" /></svg>
}

function StatusPill({ m }: { m: Monitor }) {
  if (!m.checked) return <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-muted px-2.5 text-xs font-semibold text-muted-foreground">Pending</span>
  return m.ok
    ? <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 text-xs font-semibold text-emerald-500"><CheckCircle2 className="size-3.5" />Up</span>
    : <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-red-500/15 px-2.5 text-xs font-semibold text-red-500"><XCircle className="size-3.5" />Down</span>
}

function Detail({ m, onClose }: { m: Monitor | null; onClose: () => void }) {
  const rs = m?.rs ?? []
  return (
    <Dialog open={!!m} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-4 overflow-auto sm:max-w-3xl">
        {m && (<>
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2"><span className="font-mono">{m.host}</span><StatusPill m={m} /></DialogTitle>
            <DialogDescription className="flex flex-wrap items-center gap-x-3">
              <a className="inline-flex items-center gap-1 hover:underline" href={`${m.tls ? 'https' : 'http'}://${m.host}`} target="_blank" rel="noreferrer">{m.tls ? 'HTTPS' : 'HTTP'} monitor<ExternalLink className="size-3" /></a>
              {m.checked && m.since && <span>{m.ok ? 'Up' : 'Down'} for {dur(Date.now() - m.since)}</span>}<span>checked every 1 min</span>
            </DialogDescription>
          </DialogHeader>
          {!m.checked ? <p className="text-sm text-muted-foreground">First check is running…</p> : (<>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {([['Last 24 hours', m.uptime?.h24], ['Last 7 days', m.uptime?.d7], ['Last 30 days', m.uptime?.d30]] as const).map(([l, v]) => (
                <div key={l} className="rounded-lg border px-3 py-2"><div className="text-[11px] text-muted-foreground">{l}</div><div className={cn('text-xl font-semibold tabular-nums', tone(v))}>{pct(v)}</div></div>
              ))}
              <div className="rounded-lg border px-3 py-2"><div className="text-[11px] text-muted-foreground">Avg response (24 h)</div><div className="text-xl font-semibold tabular-nums">{m.response?.avg ?? '—'}<span className="text-sm font-normal text-muted-foreground"> ms</span></div></div>
            </div>
            <div>
              <div className="mb-1 flex flex-wrap items-center gap-3 text-sm"><b>Response time</b><span className="text-xs text-muted-foreground">last 24 hours · min {m.response?.min ?? '—'} / avg {m.response?.avg ?? '—'} / max {m.response?.max ?? '—'} ms</span></div>
              <TimeChart ariaLabel={`Response time for ${m.host}, last 24 hours`} height={170} times={rs.map((r) => r.t)} fmt={(v) => `${Math.round(v)} ms`} series={[{ key: 'ms', label: 'Response', color: 'var(--viz-1)', values: rs.map((r) => r.ms) }]} />
            </div>
            <div>
              <div className="mb-1.5 flex items-center gap-3 text-sm"><b>Last 30 days</b><span className="text-xs text-muted-foreground">one bar per day</span></div>
              <Bars height={32} label={`Daily status for ${m.host}, last 30 days`} bars={(m.days ?? []).map((d) => ({ key: d.t, state: d.n === 0 ? 'none' : d.up === d.n ? 'up' : d.up / d.n < 0.5 ? 'down' : 'partial', tip: `${new Date(d.t).toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${d.n === 0 ? 'no data' : pct(+((100 * d.up) / d.n).toFixed(2)) + ' up'}` }))} />
            </div>
            <div>
              <div className="mb-1.5 text-sm font-semibold">Incidents</div>
              {!m.incidents?.length ? <p className="rounded-lg border px-3 py-3 text-sm text-muted-foreground">No incidents recorded.</p> : (
                <div className="overflow-hidden rounded-lg border text-sm">
                  <div className="grid grid-cols-[5.5rem_1fr_auto] gap-x-3 border-b bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground sm:grid-cols-[5.5rem_1fr_10rem_6rem]"><span>Status</span><span>Root cause</span><span className="hidden sm:block">Started</span><span className="text-right">Duration</span></div>
                  {m.incidents.map((i) => (
                    <div key={i.start} className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-x-3 border-b px-3 py-2 last:border-0 sm:grid-cols-[5.5rem_1fr_10rem_6rem]">
                      <span className={cn('inline-flex items-center gap-1 text-xs font-semibold', i.end ? 'text-muted-foreground' : 'text-red-500')}>{i.end ? <><CheckCircle2 className="size-3.5" />Resolved</> : <><XCircle className="size-3.5" />Ongoing</>}</span>
                      <span className="truncate font-mono text-xs" title={i.reason}>{i.reason}</span>
                      <span className="hidden text-xs text-muted-foreground sm:block">{when(i.start)}</span>
                      <span className="text-right text-xs tabular-nums">{dur(i.duration)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>)}
        </>)}
      </DialogContent>
    </Dialog>
  )
}

export function UptimeMonitors() {
  const { data } = usePoll<UptimeData>('/api/uptime', 15000)
  const [q, setQ] = useState(''); const [open, setOpen] = useState<string | null>(null)
  const list = useMemo(() => (data?.monitors ?? []).filter((m) => !q.trim() || m.host.includes(q.trim().toLowerCase())), [data, q])
  const t = data?.totals
  const sel = data?.monitors.find((m) => m.host === open) ?? null
  return (
    <div className="space-y-4">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <Card className="gap-3 px-5 py-4">
          <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Current status</div>
          {!t ? <Skeleton className="h-14" /> : (
            <div className="grid grid-cols-3 gap-2">
              <div><div className={cn('text-3xl font-semibold tabular-nums', t.down ? 'text-red-500' : 'text-muted-foreground')}>{t.down}</div><div className="flex items-center gap-1 text-xs text-muted-foreground"><ArrowDown className="size-3 text-red-500" />Down</div></div>
              <div><div className="text-3xl font-semibold tabular-nums text-emerald-500">{t.up}</div><div className="flex items-center gap-1 text-xs text-muted-foreground"><ArrowUp className="size-3 text-emerald-500" />Up</div></div>
              <div><div className="text-3xl font-semibold tabular-nums text-muted-foreground">{t.pending}</div><div className="text-xs text-muted-foreground">Pending</div></div>
            </div>
          )}
          <div className="text-xs text-muted-foreground">Using {data ? data.monitors.length : '—'} of your public hostnames · checked every minute</div>
        </Card>
        <Card className="gap-3 px-5 py-4">
          <div className="flex items-center justify-between"><div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Overall uptime</div><div className="flex items-center gap-1 text-xs text-muted-foreground">{t && t.incidents24h > 0 && <AlertTriangle className="size-3 text-amber-500" />}{t ? `${t.incidents24h} incident${t.incidents24h === 1 ? '' : 's'} in the last 24 h` : ''}</div></div>
          {!t ? <Skeleton className="h-14" /> : (
            <div className="grid grid-cols-3 gap-2">
              {([['24 hours', t.h24], ['7 days', t.d7], ['30 days', t.d30]] as const).map(([l, v]) => (
                <div key={l}><div className={cn('text-3xl font-semibold tabular-nums', tone(v))}>{pct(v)}</div><div className="text-xs text-muted-foreground">Last {l}</div></div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card className="gap-0 py-0">
        <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
          <h3 className="text-sm font-semibold">Monitors</h3>
          <div className="relative ml-auto w-full sm:w-64"><Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input className="pl-8" placeholder="Search monitors…" aria-label="Search monitors" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </div>
        {!data ? <Skeleton className="m-4 h-24" /> : !list.length ? <div className="px-5 py-8 text-center text-sm text-muted-foreground">{data.monitors.length ? 'No monitors match.' : 'No public hostnames yet.'}</div> : list.map((m) => (
          <button key={m.host} onClick={() => setOpen(m.host)} className={cn('grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b px-4 py-3 text-left last:border-0 hover:bg-muted/40 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)_6.5rem_7rem_4.5rem]', m.checked && !m.ok && 'bg-red-500/5')}>
            <div className="min-w-0">
              <div className="flex items-center gap-2"><span className={cn('size-2.5 shrink-0 rounded-full', !m.checked ? 'bg-muted-foreground/40' : m.ok ? 'bg-emerald-500' : 'bg-red-500')} /><span className="truncate font-mono text-sm font-medium">{m.host}</span></div>
              <div className="mt-0.5 flex items-center gap-1.5 pl-[18px] text-xs text-muted-foreground">{m.tls && <Lock className="size-3" />}{m.tls ? 'HTTPS' : 'HTTP'}{m.checked && <> · {m.ok ? `up ${dur(Date.now() - (m.since ?? Date.now()))}` : <span className="font-medium text-red-500">down {dur(Date.now() - (m.since ?? Date.now()))}</span>}</>}</div>
            </div>
            <div className="text-right lg:hidden"><StatusPill m={m} /></div>
            <div className="col-span-2 lg:col-span-1">{m.checked ? <Bars bars={halfHourBars(m)} label={`Status of ${m.host} over the last 24 hours`} /> : <div className="h-7 rounded bg-muted/50" />}</div>
            <div className="hidden justify-end lg:flex">{m.checked && <Spark m={m} />}</div>
            <div className="hidden text-right text-xs text-muted-foreground lg:block"><div className="text-sm font-semibold tabular-nums text-foreground">{m.ms != null ? `${m.ms} ms` : '—'}</div>response</div>
            <div className="hidden text-right lg:block"><div className={cn('text-sm font-semibold tabular-nums', tone(m.uptime?.h24))}>{pct(m.uptime?.h24)}</div><div className="text-xs text-muted-foreground">24 h</div></div>
          </button>
        ))}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-4 py-2 text-[11px] text-muted-foreground">
          <span className="font-medium">Last 24 hours, 30-minute bars:</span>
          <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-[2px] bg-emerald-500" />Up</span><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-[2px] bg-amber-500" />Partially down</span><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-[2px] bg-red-500" />Down</span><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-[2px] bg-muted-foreground/30" />No data yet</span>
        </div>
      </Card>
      <Detail m={sel} onClose={() => setOpen(null)} />
    </div>
  )
}
