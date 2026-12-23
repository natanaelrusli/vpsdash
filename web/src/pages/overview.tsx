import { useState } from 'react'
import { Link } from 'react-router'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AlertFeed, useAlerts } from '@/components/alerts-card'
import { AreaChart } from '@/components/area-chart'
import { MetricTile } from '@/components/metric-tile'
import { statusOf } from '@/components/service-status'
import { StatusBanner } from '@/components/status-banner'
import { Bars, halfHourBars, pct, type UptimeData } from '@/components/uptime-monitors'
import { ChartBlock, timeFmt, type MetricsData } from '@/components/usage-chart'
import { useDashboard } from '@/hooks/use-dashboard'
import { usePoll } from '@/hooks/use-poll'
import type { Service, SystemInfo } from '@/lib/api'
import { fmtB, fmtPct, fmtRate, toneBar, toneClass } from '@/lib/format'
import { cn } from '@/lib/utils'

function Tiles({ s }: { s: SystemInfo }) {
  const memUsed = s.mem.total - s.mem.available, memPct = (100 * memUsed) / s.mem.total
  const swapPct = s.mem.swapTotal ? (100 * (s.mem.swapTotal - s.mem.swapFree)) / s.mem.swapTotal : 0
  const diskPct = (100 * s.disk.used) / s.disk.size
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      <MetricTile label="CPU" to="/metrics" value={fmtPct(s.cpu)} tone={toneClass(s.cpu)} detail={`Load ${s.load[0].toFixed(2)} on ${s.cores} cores`}>
        <AreaChart label="CPU over the last 10 minutes" series={[{ values: s.history.cpu, color: 'var(--viz-1)' }]} max={100} format={(v) => fmtPct(v)} />
      </MetricTile>
      <MetricTile label="Memory" to="/metrics" value={fmtPct(memPct)} tone={toneClass(memPct)} detail={`${fmtB(memUsed)} of ${fmtB(s.mem.total)}, swap ${fmtPct(swapPct)}`}>
        <AreaChart label="Memory over the last 10 minutes" series={[{ values: s.history.mem, color: 'var(--viz-2)' }]} max={100} format={(v) => fmtPct(v)} />
      </MetricTile>
      <MetricTile label="Disk" to="/metrics" value={fmtPct(diskPct)} tone={toneClass(diskPct)} detail={`${fmtB(s.disk.avail)} free of ${fmtB(s.disk.size)}`}>
        <div className="px-4 pt-3 pb-4">
          <div className="h-2 overflow-hidden rounded-full bg-muted"><div className={cn('h-full rounded-full', toneBar(diskPct))} style={{ width: `${diskPct}%` }} /></div>
          <div className="mt-2 truncate text-xs text-muted-foreground tabular-nums">Read {fmtRate(s.io.read)}, write {fmtRate(s.io.write)}</div>
        </div>
      </MetricTile>
      <MetricTile label="Network" to="/bandwidth" value={<span className="flex items-center gap-1"><ArrowDown className="size-4.5 shrink-0" style={{ color: 'var(--viz-1)' }} aria-label="In" />{fmtRate(s.net.rx)}</span>} detail={<span className="flex items-center gap-1"><ArrowUp className="size-3 shrink-0" style={{ color: 'var(--viz-2)' }} aria-label="Out" />{fmtRate(s.net.tx)} out</span>}>
        <AreaChart label="Network traffic over the last 10 minutes" series={[{ label: 'In', values: s.history.rx, color: 'var(--viz-1)' }, { label: 'Out', values: s.history.tx, color: 'var(--viz-2)' }]} format={fmtRate} />
      </MetricTile>
    </div>
  )
}

function Panel({ title, to, link, children, className }: { title: string; to: string; link: string; children: React.ReactNode; className?: string }) {
  return (
    <Card className={cn('gap-0 py-0', className)}>
      <div className="flex items-center justify-between border-b py-2 pr-2 pl-4"><h2 className="text-[15px] font-semibold">{title}</h2><Button variant="ghost" size="sm" className="text-muted-foreground" render={<Link to={to} />}>{link}</Button></div>
      {children}
    </Card>
  )
}

const DOT = { ok: 'bg-emerald-500', warn: 'bg-amber-500', bad: 'bg-red-500' }
function ServiceRow({ s }: { s: Service }) {
  const st = statusOf(s)
  return (
    <Link to={`/services?q=${encodeURIComponent(s.label)}`} className="grid grid-cols-[minmax(0,1fr)_3.5rem_4.5rem] items-center gap-2 border-b px-4 py-2 text-sm tabular-nums last:border-0 hover:bg-muted/40">
      <span className="flex min-w-0 items-center gap-2.5"><span className={cn('size-2 shrink-0 rounded-full', s.muted && st.kind === 'bad' ? 'bg-muted-foreground/50' : DOT[st.kind])} /><span className="truncate font-medium">{s.label}</span>{st.kind !== 'ok' && <span className={cn('text-xs', s.muted ? 'text-muted-foreground' : 'text-red-500')}>{st.label}{s.muted && ', muted'}</span>}</span>
      <span className="text-right text-muted-foreground">{s.cpu == null ? '—' : fmtPct(s.cpu, 1)}</span>
      <span className="text-right text-muted-foreground">{fmtB(s.mem)}</span>
    </Link>
  )
}

function UsagePanel() {
  const [range, setRange] = useState('24h')
  const { data: d } = usePoll<MetricsData>(`/api/metrics?range=${range}`, 60000)
  return (
    <Card className="gap-3 px-4">
      {!d ? <Skeleton className="h-64" /> : (
        <ChartBlock title="CPU and memory" times={d.times} timeFmt={timeFmt(d.range)} height={252} yMax={100} fmt={(v) => fmtPct(v)}
          summary={<Tabs value={range} onValueChange={(v) => setRange(String(v))}><TabsList>{['1h', '24h', '7d'].map((r) => <TabsTrigger key={r} value={r}>{r}</TabsTrigger>)}</TabsList></Tabs>}
          series={[{ key: 'cpu', label: 'CPU', color: 'var(--viz-1)', values: d.series.cpu }, { key: 'mem', label: 'Memory', color: 'var(--viz-2)', values: d.series.mem }]} />
      )}
    </Card>
  )
}

export default function Overview() {
  const { data } = useDashboard()
  const { data: alerts, reload } = useAlerts()
  const { data: up } = usePoll<UptimeData>('/api/uptime', 30000)
  const s = data?.system
  return (
    <div className="space-y-4">
      <h1 className="sr-only">Overview</h1>
      {data && alerts ? <StatusBanner data={data} active={alerts.active} onChanged={reload} /> : <Skeleton className="h-12 rounded-xl" />}
      {s ? <Tiles s={s} /> : <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-40 rounded-xl" />)}</div>}
      <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <UsagePanel />
        <Panel title="Services" to="/services" link="Manage">
          {data ? <>
            <div className="grid grid-cols-[minmax(0,1fr)_3.5rem_4.5rem] gap-2 border-b px-4 py-1.5 text-xs text-muted-foreground"><span>Name</span><span className="text-right">CPU</span><span className="text-right">Memory</span></div>
            <div className="max-h-80 overflow-y-auto">{data.services.map((x) => <ServiceRow key={x.name} s={x} />)}</div>
          </> : <Skeleton className="m-4 h-40" />}
        </Panel>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title="Website uptime, last 24 hours" to="/domains" link="Details">
          {!up ? <Skeleton className="m-4 h-40" /> : !up.monitors.length ? <div className="px-4 py-6 text-sm text-muted-foreground">No public websites yet. Assign a domain to a service to start monitoring it.</div> : up.monitors.slice(0, 8).map((m) => (
            <div key={m.host} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_3.5rem] items-center gap-3 border-b px-4 py-2 text-sm last:border-0">
              <span className="truncate" title={m.host}>{m.host}</span>
              {m.checked ? <Bars height={18} bars={halfHourBars(m)} label={`Status of ${m.host} over the last 24 hours`} /> : <span className="text-xs text-muted-foreground">checking…</span>}
              <span className={cn('text-right tabular-nums', m.checked && !m.ok ? 'font-semibold text-red-500' : 'text-muted-foreground')}>{m.checked && !m.ok ? 'Down' : pct(m.uptime?.h24)}</span>
            </div>
          ))}
        </Panel>
        <Panel title="Recent alerts" to="/alerts" link="All alerts">{alerts ? <AlertFeed events={alerts.events} limit={6} /> : <Skeleton className="m-4 h-40" />}</Panel>
      </div>
    </div>
  )
}
