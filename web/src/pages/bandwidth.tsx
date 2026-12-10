import { useState } from 'react'
import { ArrowDown, ArrowUp, Table2 } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { TimeChart } from '@/components/viz/time-chart'
import { usePoll } from '@/hooks/use-poll'
import { fmtB } from '@/lib/format'
import { cn } from '@/lib/utils'

interface Pt { t: number; rx: number | null; tx: number | null; rxPk: number | null; txPk: number | null }
interface Data {
  range: string; iface: string; ifaces: string[]; live: { rx: number; tx: number }; series: Pt[]; step: number; since: number
  bytes: { rx: number; tx: number }; avg: { rx: number; tx: number } | null; peak: { rx: number; tx: number }
  usage: { today: { rx: number; tx: number }; month: { rx: number; tx: number }; d30: { rx: number; tx: number } }
  sinceBoot: Record<string, { rx: number; tx: number }>
  quota: { gb: number; count: string; used: number; pct: number } | null
}
type Unit = 'bits' | 'bytes'

const rate = (u: Unit) => (v: number) => {
  if (u === 'bits') { const b = v * 8; const s = ['bps', 'Kbps', 'Mbps', 'Gbps']; let i = 0, x = b; while (x >= 1000 && i < 3) { x /= 1000; i++ } return `${x.toFixed(x >= 100 || i === 0 ? 0 : 1)} ${s[i]}` }
  return `${fmtB(v)}/s`
}
const RANGES = [['1h', '1 hour'], ['6h', '6 hours'], ['24h', '24 hours'], ['7d', '7 days'], ['30d', '30 days']] as const

function Stat({ label, children, sub }: { label: string; children: React.ReactNode; sub?: React.ReactNode }) {
  return <Card className="gap-1 px-5 py-4"><div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</div><div className="text-2xl font-semibold tabular-nums">{children}</div>{sub && <div className="text-xs text-muted-foreground">{sub}</div>}</Card>
}
const Dir = ({ d, className }: { d: 'in' | 'out'; className?: string }) => (d === 'in' ? <ArrowDown className={cn('inline size-4', className)} style={{ color: 'var(--viz-1)' }} /> : <ArrowUp className={cn('inline size-4', className)} style={{ color: 'var(--viz-2)' }} />)

export default function Bandwidth() {
  const [range, setRange] = useState('24h'); const [iface, setIface] = useState('all'); const [table, setTable] = useState(false)
  const [unit, setUnit] = useState<Unit>(() => { try { return localStorage.getItem('vd-bw-unit') === 'bytes' ? 'bytes' : 'bits' } catch { return 'bits' } })
  const changeUnit = (u: Unit) => { setUnit(u); try { localStorage.setItem('vd-bw-unit', u) } catch { /* ignore */ } }
  const { data: d } = usePoll<Data>(`/api/bandwidth?range=${range}&iface=${iface}`, 5000)
  const f = rate(unit)
  const timeFmt = (t: number) => (range === '7d' || range === '30d' ? new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }) : new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
  const rows = d?.series ?? []
  const covered = rows.filter((r) => r.rx != null).length
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight">Bandwidth</h1>
          <p className="text-sm text-muted-foreground">Network traffic going in (download) and out (upload) of this server{d && d.iface !== 'all' ? <> on <span className="font-mono">{d.iface}</span></> : ''}.</p>
        </div>
        <ToggleGroup variant="outline" size="sm" value={[unit]} onValueChange={(v) => v[0] && changeUnit(v[0] as Unit)} aria-label="Units">
          <ToggleGroupItem value="bits">Mbps</ToggleGroupItem><ToggleGroupItem value="bytes">MB/s</ToggleGroupItem>
        </ToggleGroup>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {!d ? [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-xl" />) : (<>
          <Stat label="Now"><div className="flex flex-col text-lg leading-tight"><span><Dir d="in" /> {f(d.live.rx)}</span><span><Dir d="out" /> {f(d.live.tx)}</span></div></Stat>
          <Stat label="Peak" sub="in this range"><div className="flex flex-col text-lg leading-tight"><span><Dir d="in" /> {f(d.peak.rx)}</span><span><Dir d="out" /> {f(d.peak.tx)}</span></div></Stat>
          <Stat label="Average" sub="in this range"><div className="flex flex-col text-lg leading-tight"><span><Dir d="in" /> {d.avg ? f(d.avg.rx) : '—'}</span><span><Dir d="out" /> {d.avg ? f(d.avg.tx) : '—'}</span></div></Stat>
          <Stat label="Transferred" sub="in this range"><div className="flex flex-col text-lg leading-tight"><span><Dir d="in" /> {fmtB(d.bytes.rx)}</span><span><Dir d="out" /> {fmtB(d.bytes.tx)}</span></div></Stat>
        </>)}
      </div>

      <Card className="gap-3 px-5 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[15px] font-semibold">Traffic</h2>
          <div className="flex items-center gap-4 text-xs" aria-label="Legend">
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded" style={{ background: 'var(--viz-1)' }} />In (download)</span>
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded" style={{ background: 'var(--viz-2)' }} />Out (upload)</span>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {d && d.ifaces.length > 1 && (
              <select aria-label="Interface" className="h-8 rounded-lg border bg-background px-2 font-mono text-xs" value={iface} onChange={(e) => setIface(e.target.value)}>
                <option value="all">All interfaces</option>{d.ifaces.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            )}
            <Tabs value={range} onValueChange={(v) => setRange(String(v))}><TabsList>{RANGES.map(([v]) => <TabsTrigger key={v} value={v}>{v}</TabsTrigger>)}</TabsList></Tabs>
            <button className={cn('inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs hover:bg-muted', table && 'bg-muted')} aria-pressed={table} onClick={() => setTable((v) => !v)}><Table2 className="size-3.5" />Table</button>
          </div>
        </div>
        {!d ? <Skeleton className="h-56" /> : table ? (
          <div className="max-h-80 overflow-auto rounded-lg border">
            <table className="w-full text-sm"><thead className="sticky top-0 bg-card text-xs text-muted-foreground"><tr><th className="px-3 py-2 text-left font-medium">Time</th><th className="px-3 py-2 text-right font-medium">In (avg)</th><th className="px-3 py-2 text-right font-medium">Out (avg)</th><th className="px-3 py-2 text-right font-medium">In (peak)</th><th className="px-3 py-2 text-right font-medium">Out (peak)</th></tr></thead>
              <tbody>{[...rows].reverse().map((r) => <tr key={r.t} className="border-t tabular-nums"><td className="px-3 py-1.5">{new Date(r.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td><td className="px-3 py-1.5 text-right">{r.rx == null ? '—' : f(r.rx)}</td><td className="px-3 py-1.5 text-right">{r.tx == null ? '—' : f(r.tx)}</td><td className="px-3 py-1.5 text-right">{r.rxPk == null ? '—' : f(r.rxPk)}</td><td className="px-3 py-1.5 text-right">{r.txPk == null ? '—' : f(r.txPk)}</td></tr>)}</tbody></table>
          </div>
        ) : (
          <TimeChart ariaLabel={`Network traffic, ${range}`} height={240} times={rows.map((r) => r.t)} timeFmt={timeFmt} fmt={f}
            series={[{ key: 'rx', label: 'In', color: 'var(--viz-1)', values: rows.map((r) => r.rx) }, { key: 'tx', label: 'Out', color: 'var(--viz-2)', values: rows.map((r) => r.tx) }]} />
        )}
        {d && <p className="text-xs text-muted-foreground">Averages per {d.step >= 3600e3 ? `${Math.round(d.step / 3600e3)} h` : `${Math.round(d.step / 60e3)} min`} bucket. Collected since {new Date(d.since).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}{covered < rows.length ? ' — earlier time is empty because the dashboard wasn’t recording yet' : ''}.</p>}
      </Card>

      {d && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="gap-3 px-5 py-4">
            <h2 className="text-[15px] font-semibold">Data used</h2>
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground"><tr><th className="py-1 text-left font-medium"></th><th className="py-1 text-right font-medium">In</th><th className="py-1 text-right font-medium">Out</th><th className="py-1 text-right font-medium">Total</th></tr></thead>
              <tbody className="tabular-nums">
                {([['Today', d.usage.today], ['This month', d.usage.month], ['Last 30 days', d.usage.d30]] as const).map(([l, u]) => <tr key={l} className="border-t"><td className="py-1.5">{l}</td><td className="py-1.5 text-right">{fmtB(u.rx)}</td><td className="py-1.5 text-right">{fmtB(u.tx)}</td><td className="py-1.5 text-right font-medium">{fmtB(u.rx + u.tx)}</td></tr>)}
                {Object.entries(d.sinceBoot).map(([n, u]) => <tr key={n} className="border-t text-muted-foreground"><td className="py-1.5">Since boot · <span className="font-mono">{n}</span></td><td className="py-1.5 text-right">{fmtB(u.rx)}</td><td className="py-1.5 text-right">{fmtB(u.tx)}</td><td className="py-1.5 text-right">{fmtB(u.rx + u.tx)}</td></tr>)}
              </tbody>
            </table>
            <p className="text-xs text-muted-foreground">Today / month / 30 days are counted from when the dashboard started recording.</p>
          </Card>
          <Card className="gap-3 px-5 py-4">
            <h2 className="text-[15px] font-semibold">Monthly transfer quota</h2>
            {d.quota ? (<>
              <div className="flex items-baseline justify-between"><span className="text-2xl font-semibold tabular-nums">{d.quota.pct}%</span><span className="text-sm text-muted-foreground tabular-nums">{fmtB(d.quota.used)} of {d.quota.gb} GB · counting {d.quota.count}bound</span></div>
              <div className="h-2 overflow-hidden rounded-full bg-muted"><div className={cn('h-full rounded-full', d.quota.pct >= 90 ? 'bg-red-500' : d.quota.pct >= 75 ? 'bg-amber-500' : 'bg-primary')} style={{ width: `${Math.min(100, d.quota.pct)}%` }} /></div>
              <p className="text-xs text-muted-foreground">An alert fires at 90%.</p>
            </>) : <p className="text-sm text-muted-foreground">Does your VPS plan include a transfer cap? Add <code className="rounded bg-muted px-1 font-mono text-xs">"bandwidth": {'{'} "quotaGB": 2000, "quotaCount": "out" {'}'}</code> to config.json (<span className="font-mono">out</span>, <span className="font-mono">in</span> or <span className="font-mono">both</span>) to track usage against it and get an alert at 90%.</p>}
          </Card>
        </div>
      )}
    </section>
  )
}
