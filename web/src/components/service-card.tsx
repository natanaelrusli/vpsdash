import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card'
import type { Service } from '@/lib/api'
import { fmtB, fmtPct, fmtT, isHealthy } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ServiceActions, type Handlers } from '@/components/service-actions'
import { DomainChips, StatusBadge, VersionBadge } from '@/components/service-status'

export type { Action } from '@/components/service-actions'
type Props = Handlers & { svc: Service; busy: boolean; down: boolean }

function Stat({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs whitespace-nowrap text-muted-foreground">{label}</div>
      <div className={cn('text-sm font-semibold tabular-nums', className)}>{children}</div>
    </div>
  )
}

export function ServiceCard({ svc: s, busy, down, ...h }: Props) {
  const hOk = isHealthy(s.health)
  return (
    <Card className={cn('gap-4 transition-colors hover:border-foreground/20', down && 'border-red-500/50 hover:border-red-500/70')} data-svc={s.name}>
      <CardHeader className="flex items-center gap-3">
        <div className={cn('grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-sm font-semibold', down && 'bg-red-500/15 text-red-500')}>{s.label.slice(0, 1).toUpperCase()}</div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold leading-tight">{s.label}</div>
          <div className="truncate font-mono text-xs text-muted-foreground">{s.unit}.service</div>
        </div>
        <StatusBadge svc={s} />
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-4 gap-3">
          <Stat label="CPU">{s.cpu == null ? '—' : fmtPct(s.cpu, 1)}</Stat>
          <Stat label="Memory">{fmtB(s.mem)}</Stat>
          <Stat label="Uptime">{fmtT(s.uptime)}</Stat>
          <Stat label="Health" className={s.health ? (hOk ? 'text-emerald-500' : 'text-red-500') : 'text-muted-foreground'}>{s.health ? (hOk ? `${s.health.ms} ms` : 'down') : '—'}</Stat>
        </div>
        {s.restarts > 0 && <div className="mt-3 text-xs text-amber-500">Restarted automatically {s.restarts} time{s.restarts > 1 ? 's' : ''} since it was last started by hand</div>}
        {s.domains.length > 0 && <div className="mt-3"><DomainChips svc={s} /></div>}
      </CardContent>
      <CardFooter className="mt-auto flex-wrap justify-between gap-2 border-t bg-transparent py-3">
        <ServiceActions svc={s} busy={busy} {...h} />
        <VersionBadge svc={s} />
      </CardFooter>
    </Card>
  )
}
