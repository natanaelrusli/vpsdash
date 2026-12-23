import { CheckCircle2, ExternalLink, TriangleAlert } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { ActiveAlertRow, type ActiveAlert } from '@/components/alerts-card'
import type { DashState, Service } from '@/lib/api'
import { isHealthy } from '@/lib/format'

export const isDown = (s: Service) => s.state !== 'active' || (s.health != null && !isHealthy(s.health))
/** Down, and nobody has muted it: this is what badges and headlines count. */
export const needsAttention = (s: Service) => isDown(s) && !s.muted

/** One sentence on the state of the server, followed by whatever is wrong right now. */
export function StatusBanner({ data, active, onChanged }: { data: DashState; active: ActiveAlert[]; onChanged: () => void }) {
  const open = active.filter((a) => !a.muted), muted = active.length - open.length
  // A service that just went down shows up here before its alert has fired.
  const fresh = data.services.filter((s) => needsAttention(s) && !open.some((a) => a.key === 'svc:' + s.name))
  const n = open.length + fresh.length
  return (
    <Card className="gap-0 py-0" role="status">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        {n ? <TriangleAlert className="size-5 text-red-500" /> : <CheckCircle2 className="size-5 text-emerald-500" />}
        <div className="text-[15px] font-semibold">{n ? `${n} thing${n > 1 ? 's need' : ' needs'} attention` : 'Everything is running normally'}</div>
        <div className="text-sm text-muted-foreground">{data.services.filter((s) => !isDown(s)).length} of {data.services.length} services healthy{muted > 0 && `, ${muted} muted alert${muted > 1 ? 's' : ''}`}</div>
        {data.links.length > 0 && (
          <div className="ml-auto flex flex-wrap gap-x-4 gap-y-1">
            {data.links.map((l) => <a key={l.label} href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground hover:underline">{l.label}<ExternalLink className="size-3" /></a>)}
          </div>
        )}
      </div>
      {n > 0 && (
        <div className="border-t bg-red-500/[0.04]">
          {open.map((a) => <ActiveAlertRow key={a.key} a={a} onChanged={onChanged} />)}
          {fresh.map((s) => <ActiveAlertRow key={s.name} a={{ key: 'svc:' + s.name, title: `${s.label} is ${s.state === 'active' ? 'not responding' : s.state}`, detail: '', since: null, muted: false }} onChanged={onChanged} pending />)}
        </div>
      )}
    </Card>
  )
}
