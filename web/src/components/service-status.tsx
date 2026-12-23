import { BellOff, Globe } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { Service } from '@/lib/api'
import { isHealthy } from '@/lib/format'
import { cn } from '@/lib/utils'

export function statusOf(s: Service) {
  const label = s.state === 'active' && s.health && !isHealthy(s.health) ? 'unhealthy' : s.state
  const kind = label === 'active' ? 'ok' : ['activating', 'deactivating', 'reloading'].includes(label) ? 'warn' : 'bad'
  return { label, kind } as const
}
const TONE = { ok: 'bg-emerald-500/15 text-emerald-500', warn: 'bg-amber-500/15 text-amber-500', bad: 'bg-red-500/15 text-red-500' }

export function StatusBadge({ svc }: { svc: Service }) {
  const { label, kind } = statusOf(svc)
  if (svc.muted && kind !== 'ok') return <Badge variant="secondary" className="h-6 gap-1.5 px-2.5 font-semibold text-muted-foreground capitalize" title="Alerts for this service are muted"><BellOff />{label}</Badge>
  return <Badge variant="secondary" className={cn('h-6 gap-1.5 px-2.5 font-semibold capitalize', TONE[kind])}><span className={cn('size-1.5 rounded-full bg-current')} />{label}</Badge>
}

export function VersionBadge({ svc: s }: { svc: Service }) {
  if (!s.version) return null
  return (
    <Badge variant="outline" className="h-6 font-mono" title={`${s.version.sha}${s.version.ahead ? ` · ${s.version.ahead} commit(s) after ${s.version.tag}` : ''}${s.version.branch ? ` · ${s.version.branch}` : ' · pinned'}`}>
      {s.version.tag ? s.version.tag + (s.version.ahead ? `+${s.version.ahead}` : '') : s.version.sha}
    </Badge>
  )
}

/** Primary domain as a link, aliases as a +N count. */
export function DomainChips({ svc: s }: { svc: Service }) {
  const prim = s.domains.filter((d) => d.kind === 'primary')
  if (!s.domains.length) return null
  const aliases = s.domains.length - prim.length
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {prim.map((d) => (
        <a key={d.host} href={`${d.tls ? 'https' : 'http'}://${d.host}`} target="_blank" rel="noreferrer" className="inline-flex h-6 max-w-full items-center gap-1 truncate rounded-md border px-2 font-mono text-xs hover:bg-muted">
          <Globe className="size-3 shrink-0 text-muted-foreground" /><span className="truncate">{d.host}</span>
        </a>
      ))}
      {aliases > 0 && <Badge variant="outline" className="h-6">+{aliases} alias{aliases > 1 ? 'es' : ''}</Badge>}
    </div>
  )
}
