import { CheckCircle2, ExternalLink, TriangleAlert } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import type { DashState } from '@/lib/api'
import { isHealthy } from '@/lib/format'

export const isDown = (s: DashState['services'][number]) => s.state !== 'active' || (s.health != null && !isHealthy(s.health))

export function StatusBanner({ data }: { data: DashState }) {
  const down = data.services.filter(isDown)
  const { mem, disk } = data.system
  const memPct = ((mem.total - mem.available) / mem.total) * 100, diskPct = (disk.used / disk.size) * 100
  const warns: string[] = []
  if (memPct > 90) warns.push(`memory ${memPct.toFixed(0)}%`)
  if (diskPct > 85) warns.push(`disk ${diskPct.toFixed(0)}%`)

  let kind: 'ok' | 'bad' | 'warn' = 'ok'
  let title = 'All systems operational'
  let sub = `${data.services.length} services running normally`
  if (down.length) { kind = 'bad'; title = `${down.length} service${down.length > 1 ? 's' : ''} need attention`; sub = down.map((x) => x.label).join(', ') }
  else if (warns.length) { kind = 'warn'; title = 'Resource warning'; sub = 'High usage: ' + warns.join(', ') }

  const tone = { ok: 'bg-emerald-500/15 text-emerald-500', bad: 'bg-red-500/15 text-red-500', warn: 'bg-amber-500/15 text-amber-500' }[kind]
  return (
    <Card className="mb-4 flex-row flex-wrap items-center gap-4 px-5 py-4" role="status">
      <div className={`grid size-10 place-items-center rounded-xl ${tone}`}>{kind === 'ok' ? <CheckCircle2 className="size-5" /> : <TriangleAlert className="size-5" />}</div>
      <div><div className="font-semibold">{title}</div><div className="text-sm text-muted-foreground">{sub}</div></div>
      <div className="ml-auto flex flex-wrap gap-2">
        {data.links.map((l) => (
          <a key={l.label} href={l.url} target="_blank" rel="noopener noreferrer">
            <Badge variant="outline" className="h-7 gap-1.5 px-3 text-[13px] font-normal text-muted-foreground hover:text-foreground">{l.label}<ExternalLink className="size-3" /></Badge>
          </a>
        ))}
      </div>
    </Card>
  )
}
