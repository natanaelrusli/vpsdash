import { Link } from 'react-router'
import { Skeleton } from '@/components/ui/skeleton'
import { Button } from '@/components/ui/button'
import { GaugeCard } from '@/components/gauge-card'
import { StatusBanner } from '@/components/status-banner'
import { AlertsCard } from '@/components/alerts-card'
import { useDashboard } from '@/hooks/use-dashboard'
import { fmtB } from '@/lib/format'

export default function Overview() {
  const { data } = useDashboard()
  const s = data?.system
  const memUsed = s ? s.mem.total - s.mem.available : 0
  const swapUsed = s ? s.mem.swapTotal - s.mem.swapFree : 0
  const pc = (v: number) => v.toFixed(0) + '%'
  return (
    <>
      {data && s ? <StatusBanner data={data} /> : <Skeleton className="mb-4 h-[74px] rounded-xl" />}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {s ? (<>
          <GaugeCard label="CPU" pct={s.cpu} big={<b>{s.cpu.toFixed(1)}%</b>} detail={`${s.cores} cores`} series={s.history.cpu} max={100} format={pc} />
          <GaugeCard label="Memory" pct={(memUsed / s.mem.total) * 100} big={<><b>{fmtB(memUsed)}</b> / {fmtB(s.mem.total)}</>} detail={`Swap ${fmtB(swapUsed)} / ${fmtB(s.mem.swapTotal)}`} series={s.history.mem} max={100} format={pc} />
          <GaugeCard label="Disk (/)" pct={(s.disk.used / s.disk.size) * 100} big={<><b>{fmtB(s.disk.used)}</b> / {fmtB(s.disk.size)}</>} detail={`${fmtB(s.disk.avail)} free`} usageBar />
          <GaugeCard label="Load average" pct={(s.load[0] / s.cores) * 100} big={<b>{s.load[0].toFixed(2)}</b>} detail={`5m ${s.load[1].toFixed(2)} · 15m ${s.load[2].toFixed(2)}`} series={s.history.load} format={(v) => v.toFixed(2)} />
        </>) : [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[170px] rounded-xl" />)}
      </div>
      <AlertsCard limit={5} action={<Button variant="ghost" size="sm" render={<Link to="/alerts" />}>View all</Button>} />
    </>
  )
}
