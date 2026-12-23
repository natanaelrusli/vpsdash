import { useState } from 'react'
import { toast } from 'sonner'
import { ArrowDown, ArrowUp, Table2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { TimeChart } from '@/components/viz/time-chart'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { fmtB } from '@/lib/format'
import { cn } from '@/lib/utils'

interface Pt { t: number; rx: number | null; tx: number | null; rxPk: number | null; txPk: number | null }
interface Data {
  range: string; iface: string; ifaces: string[]; live: { rx: number; tx: number }; series: Pt[]; step: number; since: number
  bytes: { rx: number; tx: number }; avg: { rx: number; tx: number } | null; peak: { rx: number; tx: number }
  usage: { today: { rx: number; tx: number }; month: { rx: number; tx: number }; d30: { rx: number; tx: number } }
  sinceBoot: Record<string, { rx: number; tx: number }>
  quota: { gb: number; count: string; used: number; pct: number; alertPct: number; cycle: 'monthly' | 'yearly'; day: number; month: number; cycleStart: number; cycleEnd: number; since: number | null } | null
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

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
function QuotaCard({ q, reload }: { q: Data['quota']; reload: () => void }) {
  const [edit, setEdit] = useState(false)
  const [gb, setGb] = useState(''); const [count, setCount] = useState('out'); const [alertPct, setAlertPct] = useState('90'); const [busy, setBusy] = useState(false)
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly'); const [day, setDay] = useState('1'); const [month, setMonth] = useState('1')
  const start = () => { setGb(q ? String(q.gb) : ''); setCount(q?.count ?? 'out'); setAlertPct(String(q?.alertPct ?? 90)); setCycle(q?.cycle ?? 'monthly'); setDay(String(q?.day ?? 1)); setMonth(String(q?.month ?? 1)); setEdit(true) }
  async function save(clear = false) {
    setBusy(true)
    const { data } = await api<{ ok?: boolean; error?: string }>('/api/bandwidth/quota', { method: 'POST', body: JSON.stringify(clear ? { gb: 0 } : { gb, count, alertPct, cycle, day, month }) })
    setBusy(false)
    if (data.ok) { toast.success(clear ? 'Quota removed' : 'Quota saved'); setEdit(false); reload() } else toast.error(data.error || 'Could not save')
  }
  return (
    <Card className="gap-3 px-5 py-4">
      <div className="flex items-center gap-2"><h2 className="text-[15px] font-semibold">Transfer quota{q ? ` · ${q.cycle}` : ''}</h2>{q && !edit && <Button size="xs" variant="ghost" className="ml-auto" onClick={start}>Edit</Button>}</div>
      {edit || !q ? (
        <div className="space-y-3">
          {!q && !edit && <p className="text-sm text-muted-foreground">Does your VPS plan include a transfer cap (monthly or yearly)? Set it to track usage against your billing cycle and get an alert before you hit it.</p>}
          {(edit || !q) && edit ? (<>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="space-y-1 text-xs text-muted-foreground">Limit per cycle (GB)<Input autoFocus inputMode="decimal" placeholder="e.g. 2000" value={gb} onChange={(e) => setGb(e.target.value.replace(/[^\d.]/g, ''))} className="font-mono text-foreground" /></label>
              <label className="space-y-1 text-xs text-muted-foreground">Counts<select className="h-8 w-full rounded-lg border bg-background px-2 text-sm text-foreground" value={count} onChange={(e) => setCount(e.target.value)}><option value="out">Outbound only</option><option value="in">Inbound only</option><option value="both">In + out</option></select></label>
              <label className="space-y-1 text-xs text-muted-foreground">Alert at (%)<Input inputMode="numeric" value={alertPct} onChange={(e) => setAlertPct(e.target.value.replace(/\D/g, ''))} className="font-mono text-foreground" /></label>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="space-y-1 text-xs text-muted-foreground">Cycle<select className="h-8 w-full rounded-lg border bg-background px-2 text-sm text-foreground" value={cycle} onChange={(e) => setCycle(e.target.value as 'monthly' | 'yearly')}><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></label>
              {cycle === 'yearly' && <label className="space-y-1 text-xs text-muted-foreground">Resets in<select className="h-8 w-full rounded-lg border bg-background px-2 text-sm text-foreground" value={month} onChange={(e) => setMonth(e.target.value)}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>}
              <label className="space-y-1 text-xs text-muted-foreground">{cycle === 'yearly' ? 'On day' : 'Resets on day of month'}<Input inputMode="numeric" value={day} onChange={(e) => setDay(e.target.value.replace(/\D/g, '').slice(0, 2))} className="font-mono text-foreground" /></label>
            </div>
            <div className="flex gap-2"><Button size="sm" disabled={!gb || !day || busy} onClick={() => save()}>Save</Button><Button size="sm" variant="ghost" onClick={() => setEdit(false)}>Cancel</Button>{q && <Button size="sm" variant="ghost" className="ml-auto text-red-500" disabled={busy} onClick={() => save(true)}>Remove quota</Button>}</div>
            <p className="text-xs text-muted-foreground">Match your provider’s billing cycle and what it counts (many count only outbound). If the reset day doesn’t exist in a month (e.g. the 31st), the last day of that month is used.</p>
          </>) : <Button size="sm" variant="outline" className="self-start" onClick={start}>Set a quota</Button>}
        </div>
      ) : (<>
        <div className="flex items-baseline justify-between"><span className="text-2xl font-semibold tabular-nums">{q.pct}%</span><span className="text-sm text-muted-foreground tabular-nums">{fmtB(q.used)} of {q.gb} GB · counting {q.count === 'both' ? 'in + out' : q.count + 'bound'}</span></div>
        <div className="h-2 overflow-hidden rounded-full bg-muted"><div className={cn('h-full rounded-full', q.pct >= q.alertPct ? 'bg-red-500' : q.pct >= q.alertPct - 15 ? 'bg-amber-500' : 'bg-(--viz-1)')} style={{ width: `${Math.min(100, q.pct)}%` }} /></div>
        <p className="text-xs text-muted-foreground">Cycle {new Date(q.cycleStart).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })} → resets {new Date(q.cycleEnd).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })} (in {Math.max(0, Math.ceil((q.cycleEnd - Date.now()) / 864e5))} days). Alert at {q.alertPct}%.{q.since && q.since > q.cycleStart ? ` Usage is counted from ${new Date(q.since).toLocaleDateString([], { month: 'short', day: 'numeric' })}, when recording began, so it may under-count this cycle.` : ''}</p>
      </>)}
    </Card>
  )
}

export default function Bandwidth() {
  const [range, setRange] = useState('24h'); const [iface, setIface] = useState('all'); const [table, setTable] = useState(false)
  const [unit, setUnit] = useState<Unit>(() => { try { return localStorage.getItem('vd-bw-unit') === 'bytes' ? 'bytes' : 'bits' } catch { return 'bits' } })
  const changeUnit = (u: Unit) => { setUnit(u); try { localStorage.setItem('vd-bw-unit', u) } catch { /* ignore */ } }
  const { data: d, reload } = usePoll<Data>(`/api/bandwidth?range=${range}&iface=${iface}`, 5000)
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
          <QuotaCard q={d.quota} reload={reload} />
        </div>
      )}
    </section>
  )
}
