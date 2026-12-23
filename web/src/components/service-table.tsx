import { Card } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { Service } from '@/lib/api'
import { fmtB, fmtPct, fmtT, isHealthy } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ServiceActions, type Handlers } from '@/components/service-actions'
import { DomainChips, StatusBadge, VersionBadge } from '@/components/service-status'
import { needsAttention } from '@/components/status-banner'

export function ServiceTable({ services, pending, ...h }: Handlers & { services: Service[]; pending: Set<string> }) {
  return (
    <Card className="py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Service</TableHead><TableHead>Status</TableHead><TableHead className="hidden md:table-cell">Version</TableHead>
            <TableHead className="hidden text-right lg:table-cell">CPU</TableHead><TableHead className="hidden text-right lg:table-cell">Memory</TableHead><TableHead className="hidden text-right lg:table-cell">Uptime</TableHead>
            <TableHead className="hidden text-right xl:table-cell">Restarts</TableHead><TableHead className="hidden text-right xl:table-cell">Health</TableHead>
            <TableHead className="pr-4 text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {services.map((s) => (
            <TableRow key={s.name} data-svc={s.name} className={cn(needsAttention(s) && 'bg-red-500/5')}>
              <TableCell className="pl-4"><div className="font-medium">{s.label}</div><div className="font-mono text-xs text-muted-foreground">{s.unit}.service</div>{s.domains.length > 0 && <div className="mt-1"><DomainChips svc={s} /></div>}</TableCell>
              <TableCell><StatusBadge svc={s} /></TableCell>
              <TableCell className="hidden md:table-cell"><VersionBadge svc={s} /></TableCell>
              <TableCell className="hidden text-right tabular-nums lg:table-cell">{s.cpu == null ? '—' : fmtPct(s.cpu, 1)}</TableCell>
              <TableCell className="hidden text-right tabular-nums lg:table-cell">{fmtB(s.mem)}</TableCell>
              <TableCell className="hidden text-right tabular-nums lg:table-cell">{fmtT(s.uptime)}</TableCell>
              <TableCell className="hidden text-right tabular-nums xl:table-cell">{s.restarts}</TableCell>
              <TableCell className={cn('hidden text-right tabular-nums xl:table-cell', s.health && (isHealthy(s.health) ? 'text-emerald-500' : 'text-red-500'))}>{s.health ? (isHealthy(s.health) ? `${s.health.ms} ms` : 'down') : '—'}</TableCell>
              <TableCell className="pr-4"><div className="flex justify-end"><ServiceActions svc={s} busy={pending.has(s.name)} {...h} /></div></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  )
}
