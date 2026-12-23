import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { BellOff, BellRing, CheckCircle2, Info, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useDashboard } from '@/hooks/use-dashboard'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { fmtAgo, fmtT, fmtWhen } from '@/lib/format'
import type { NotifyConfig } from '@/components/notifications-card'

export interface AlertEvent { id: string; ts: number; level: 'alert' | 'ok' | 'info'; key?: string; title: string; detail?: string }
export interface ActiveAlert { key: string; title: string; detail: string; since: number | null; muted: boolean }
export interface Thresholds { cpu: number; cpuMinutes: number; mem: number; swap: number; disk: number; downChecks: number }
export interface AlertData {
  events: AlertEvent[]; active: ActiveAlert[]; mutes: { key: string; until: number }[]; thresholds: Thresholds; defaults: Thresholds
  channels: { telegram: boolean; webhook: boolean }; config?: NotifyConfig
}
export const useAlerts = () => usePoll<AlertData>('/api/alerts', 15000)

const DURATIONS = [['1 hour', 1], ['8 hours', 8], ['1 day', 24], ['1 week', 168], ['Until I unmute it', 0]] as const

export function ActiveAlertRow({ a, until, onChanged, pending }: { a: ActiveAlert; until?: number; onChanged: () => void; pending?: boolean }) {
  const { data, refresh } = useDashboard()
  const svc = a.key.startsWith('svc:') ? data?.services.find((s) => 'svc:' + s.name === a.key) : undefined
  async function mute(body: { hours?: number; unmute?: boolean }) {
    try {
      const { data: r } = await api<{ ok?: boolean; error?: string }>('/api/alerts/mute', { method: 'POST', body: JSON.stringify({ key: a.key, ...body }) })
      if (r.ok) toast.success(body.unmute ? 'Alert unmuted' : 'Alert muted'); else toast.error(r.error || 'Could not change the alert')
    } catch (e) { toast.error((e as Error).message) }
    onChanged(); refresh()
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2.5 text-sm last:border-0">
      <div className="min-w-0 flex-1 basis-56">
        <span className="font-medium">{a.title}</span>
        <span className="ml-2 text-xs text-muted-foreground">{[a.since && `for ${fmtT(Math.round((Date.now() - a.since) / 1000))}`, a.detail, a.muted && (until ? `muted until ${fmtWhen(until)}` : 'muted')].filter(Boolean).join(', ')}</span>
      </div>
      <div className="flex gap-1.5">
        {svc && <Button size="sm" variant="outline" render={<Link to={`/logs?unit=${encodeURIComponent(svc.unit)}`} />}>Logs</Button>}
        {svc && svc.state !== 'active' && svc.actions.includes('start') && <Button size="sm" variant="outline" render={<Link to={`/services?q=${encodeURIComponent(svc.label)}`} />}>Open service</Button>}
        {a.muted ? <Button size="sm" variant="outline" onClick={() => mute({ unmute: true })}><BellRing />Unmute</Button> : !pending && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="sm" variant="outline" />}><BellOff />Mute</DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">{DURATIONS.map(([l, h]) => <DropdownMenuItem key={h} onClick={() => mute({ hours: h })}>{l}</DropdownMenuItem>)}</DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  )
}

type Grouped = AlertEvent & { count: number; first: number }

/** Newest first. Identical neighbours collapse into one row with a count. */
export function AlertFeed({ events, limit }: { events: AlertEvent[]; limit: number }) {
  const [more, setMore] = useState(0)
  const rows = useMemo(() => events.reduce<Grouped[]>((a, e) => {
    const last = a[a.length - 1]
    if (last && last.title === e.title && last.level === e.level) { last.count++; last.first = e.ts } else a.push({ ...e, count: 1, first: e.ts })
    return a
  }, []), [events])
  const shown = rows.slice(0, limit + more)
  if (!rows.length) return <div className="px-4 py-6 text-sm text-muted-foreground">No alerts yet. Kuro checks services, CPU, memory, swap and disk every 30 seconds.</div>
  return (
    <>
      {shown.map((e) => {
        const I = e.level === 'ok' ? CheckCircle2 : e.level === 'info' ? Info : TriangleAlert
        return (
          <div key={e.id} className="flex items-start gap-3 border-b px-4 py-2.5 text-sm last:border-0">
            <I aria-label={e.level === 'ok' ? 'Recovered' : e.level === 'info' ? 'Info' : 'Alert'} className={`mt-0.5 size-4 shrink-0 ${e.level === 'ok' ? 'text-emerald-500' : e.level === 'info' ? 'text-sky-500' : 'text-red-500'}`} />
            <div className="min-w-0 flex-1">
              <div className="font-medium">{e.title}{e.count > 1 && <span className="ml-2 text-xs font-normal text-muted-foreground">{e.count} times since {fmtWhen(e.first)}</span>}</div>
              {e.detail && <div className="truncate text-xs text-muted-foreground" title={e.detail}>{e.detail}</div>}
            </div>
            <time className="shrink-0 text-xs text-muted-foreground tabular-nums" title={fmtWhen(e.ts)}>{fmtAgo(e.ts)}</time>
          </div>
        )
      })}
      {limit > 10 && rows.length > shown.length && <div className="border-t p-2 text-center"><Button size="sm" variant="ghost" onClick={() => setMore((m) => m + 30)}>Show older</Button></div>}
    </>
  )
}
