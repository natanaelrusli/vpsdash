import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageHeader } from '@/components/page-header'
import { ChartBlock, timeFmt, type MetricsData, type Range } from '@/components/usage-chart'
import { usePoll } from '@/hooks/use-poll'
import { fmtB, fmtPct, fmtRate, fmtWhen, toneBar } from '@/lib/format'
import { cn } from '@/lib/utils'

const RANGES: Range[] = ['1h', '6h', '24h', '7d', '30d', '90d']
const FIELDS = ['cpu', 'mem', 'swap', 'load', 'disk', 'read', 'write'] as const
const avg = (v: (number | null)[]) => { const n = v.filter((x): x is number => x != null); return n.length ? n.reduce((a, b) => a + b, 0) / n.length : null }

function downloadCsv(d: MetricsData) {
  const svc = Object.entries(d.services)
  const head = ['time', 'cpu_pct', 'memory_pct', 'swap_pct', 'load_1m', 'disk_pct', 'disk_read_bytes_s', 'disk_write_bytes_s', ...svc.flatMap(([n]) => [`${n}_memory_bytes`, `${n}_cpu_pct`])]
  const rows = d.times.map((t, i) => [new Date(t).toISOString(), ...FIELDS.map((f) => d.series[f][i] ?? ''), ...svc.flatMap(([, s]) => [s.mem[i] ?? '', s.cpu[i] ?? ''])].join(','))
  const url = URL.createObjectURL(new Blob([[head.join(','), ...rows].join('\n')], { type: 'text/csv' }))
  const a = document.createElement('a'); a.href = url; a.download = `kuro-metrics-${d.range}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Spark({ values, color }: { values: (number | null)[]; color: string }) {
  const max = Math.max(...values.map((v) => v ?? 0)) || 1, W = 160, H = 26
  let d = '', open = false
  values.forEach((v, i) => { if (v == null) { open = false; return } d += `${open ? 'L' : 'M'}${((i / Math.max(1, values.length - 1)) * W).toFixed(1)} ${(H - 2 - (v / max) * (H - 5)).toFixed(1)}`; open = true })
  return <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-6.5 w-full max-w-48" aria-hidden><path d={d} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" /></svg>
}

function ServiceUsage({ d }: { d: MetricsData }) {
  const [sort, setSort] = useState<'mem' | 'cpu'>('mem')
  const rows = Object.entries(d.services).map(([name, s]) => ({ name, label: s.label, s, mem: avg(s.mem), cpu: avg(s.cpu), memMax: Math.max(...s.mem.map((v) => v ?? 0)), cpuMax: Math.max(...s.cpu.map((v) => v ?? 0)) })).sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1))
  const th = (k: 'mem' | 'cpu', label: string) => <th className="py-2 pr-4 text-right font-medium" aria-sort={sort === k ? 'descending' : undefined}><button className={cn('hover:text-foreground', sort === k && 'text-foreground')} onClick={() => setSort(k)}>{label}{sort === k && ' ↓'}</button></th>
  return (
    <Card className="gap-0 py-0">
      <div className="px-4 pt-3.5 pb-2"><h2 className="text-[15px] font-semibold">By service</h2></div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b text-xs text-muted-foreground"><tr><th className="py-2 pl-4 text-left font-medium">Service</th><th className="w-52 px-3 py-2 text-left font-medium max-md:hidden">Memory over time</th>{th('mem', 'Memory avg')}<th className="py-2 pr-4 text-right font-medium max-sm:hidden">Peak</th><th className="w-52 px-3 py-2 text-left font-medium max-lg:hidden">CPU over time</th>{th('cpu', 'CPU avg')}<th className="py-2 pr-4 text-right font-medium max-sm:hidden">Peak</th></tr></thead>
          <tbody className="tabular-nums">
            {rows.map((r) => (
              <tr key={r.name} className="border-b last:border-0">
                <td className="py-2 pl-4 font-medium">{r.label}</td>
                <td className="px-3 py-1.5 max-md:hidden"><Spark values={r.s.mem} color="var(--viz-2)" /></td>
                <td className="py-2 pr-4 text-right">{fmtB(r.mem)}</td><td className="py-2 pr-4 text-right text-muted-foreground max-sm:hidden">{r.mem == null ? '—' : fmtB(r.memMax)}</td>
                <td className="px-3 py-1.5 max-lg:hidden"><Spark values={r.s.cpu} color="var(--viz-1)" /></td>
                <td className="py-2 pr-4 text-right">{r.cpu == null ? '—' : fmtPct(r.cpu, 1)}</td><td className="py-2 pr-4 text-right text-muted-foreground max-sm:hidden">{r.cpu == null ? '—' : fmtPct(r.cpuMax, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">Each trend is scaled to its own peak. 100% CPU is one full core. A dash means the service was not running.</p>
    </Card>
  )
}

export default function Metrics() {
  const [params, setParams] = useSearchParams()
  const range = (RANGES.includes(params.get('range') as Range) ? params.get('range') : '24h') as Range
  const { data: d, error } = usePoll<MetricsData>(`/api/metrics?range=${range}`, 30000)
  const tf = timeFmt(range)
  const pk = (f: (typeof FIELDS)[number], fmt: (v: number) => string) => d?.stats[f] ? `average ${fmt(d.stats[f].avg)}, peak ${fmt(d.stats[f].max)}` : ''
  const common = d ? { times: d.times, timeFmt: tf, height: 190 } : null
  const gap = d && d.since > d.times[0] + d.step
  return (
    <section className="space-y-5">
      <PageHeader title="Metrics" actions={<>
        <Tabs value={range} onValueChange={(v) => setParams({ range: String(v) }, { replace: true })}><TabsList>{RANGES.map((r) => <TabsTrigger key={r} value={r}>{r}</TabsTrigger>)}</TabsList></Tabs>
        <Button variant="outline" disabled={!d} onClick={() => d && downloadCsv(d)}><Download />CSV</Button>
      </>}>How this server and its services have been using CPU, memory and disk.</PageHeader>
      {error && !d && <Card className="px-4 text-sm text-red-500">Could not load metrics: {error}</Card>}
      {!d || !common ? !error && <div className="grid gap-4 lg:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-64 rounded-xl" />)}</div> : (<>
        {gap && <p className="text-sm text-muted-foreground">Kuro began recording on {fmtWhen(d.since)}, so anything before that is blank.</p>}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="px-4"><ChartBlock title="CPU" summary={pk('cpu', (v) => fmtPct(v))} {...common} yMax={100} fmt={fmtPct} series={[{ key: 'cpu', label: 'CPU', color: 'var(--viz-1)', values: d.series.cpu }]} /></Card>
          <Card className="px-4"><ChartBlock title="Memory and swap" summary={pk('mem', (v) => fmtPct(v))} {...common} yMax={100} fmt={fmtPct} series={[{ key: 'mem', label: 'Memory', color: 'var(--viz-2)', values: d.series.mem }, { key: 'swap', label: 'Swap', color: 'var(--viz-3)', values: d.series.swap }]} /></Card>
          <Card className="px-4"><ChartBlock title="Load average" summary={pk('load', (v) => v.toFixed(2))} {...common} yMax={Math.max(d.cores * 1.25, Math.ceil((d.stats.load?.max ?? 0) * 1.1))} fmt={(v) => v.toFixed(v < 10 ? 2 : 0)} refLine={{ value: d.cores, label: `${d.cores} cores, fully busy` }} series={[{ key: 'load', label: 'Load (1 min)', color: 'var(--viz-1)', values: d.series.load }]} /></Card>
          <Card className="px-4"><ChartBlock title="Disk activity" {...common} fmt={fmtRate} series={[{ key: 'read', label: 'Read', color: 'var(--viz-1)', values: d.series.read }, { key: 'write', label: 'Write', color: 'var(--viz-2)', values: d.series.write }]} /></Card>
          <Card className="gap-x-8 px-4 lg:col-span-2 lg:grid lg:grid-cols-2"><ChartBlock title="Disk space used" summary={d.forecast ? (d.forecast.days != null ? `At this week’s pace, full in about ${d.forecast.days} days` : 'Not growing noticeably this week') : ''} {...common} yMax={100} fmt={fmtPct} series={[{ key: 'disk', label: 'Used on /', color: 'var(--viz-1)', values: d.series.disk }]} />
          <div className="space-y-3">
            <h2 className="flex min-h-8 items-center text-[15px] font-semibold">Mounted disks</h2>
            {d.disks.map((x) => { const p = (100 * x.used) / x.size; return (
              <div key={x.mount}>
                <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-sm"><span className="font-mono">{x.mount} <span className="text-xs text-muted-foreground">{x.fs}</span></span><span className="text-muted-foreground tabular-nums"><b className="font-semibold text-foreground">{fmtPct(p)}</b> used, {fmtB(x.avail)} free of {fmtB(x.size)}</span></div>
                <div className="h-2 overflow-hidden rounded-full bg-muted"><div className={cn('h-full rounded-full', toneBar(p))} style={{ width: `${p}%` }} /></div>
              </div>
            ) })}
          </div></Card>
        </div>
        <ServiceUsage d={d} />
      </>)}
    </section>
  )
}
