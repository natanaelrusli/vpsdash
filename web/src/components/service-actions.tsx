import { DatabaseBackup, Globe, FileText, History, Loader2, MoreHorizontal, Play, RotateCw, Square, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { Service } from '@/lib/api'

export type Action = 'restart' | 'start' | 'stop' | 'deploy'
export interface Handlers { onAction: (s: Service, a: Action) => void; onLogs: (s: Service) => void; onHistory: (s: Service) => void; onBackups: (s: Service) => void; onDomains: (s: Service) => void }

/** Primary actions inline, everything else in a "more" menu. */
export function ServiceActions({ svc: s, busy, onAction, onLogs, onHistory, onBackups, onDomains }: Handlers & { svc: Service; busy: boolean }) {
  const running = s.state === 'active'
  const canDeploy = !!s.deployApp && s.actions.includes('deploy')
  const icon = (I: typeof Play) => (busy ? <Loader2 className="animate-spin" /> : <I />)
  return (
    <div className="flex items-center gap-1.5">
      {s.actions.includes('start') && !running && <Button size="sm" disabled={busy} onClick={() => onAction(s, 'start')}>{icon(Play)}Start</Button>}
      {canDeploy && <Button size="sm" variant="outline" disabled={busy} onClick={() => onAction(s, 'deploy')}>{icon(Upload)}Deploy</Button>}
      {s.actions.includes('restart') && (running || !s.actions.includes('start')) && <Button size="sm" variant="outline" disabled={busy} onClick={() => onAction(s, 'restart')}>{icon(RotateCw)}Restart</Button>}
      <Button size="sm" variant="outline" onClick={() => onLogs(s)}><FileText />Logs</Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={`More actions for ${s.label}`} />}><MoreHorizontal /></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => onDomains(s)}><Globe />Domains{s.domains.length ? ` (${s.domains.length})` : ''}</DropdownMenuItem>
          {s.deployApp && <DropdownMenuItem onClick={() => onHistory(s)}><History />Version history</DropdownMenuItem>}
          {(s.backup || s.group === 'apps') && <DropdownMenuItem onClick={() => onBackups(s)}><DatabaseBackup />{s.backup ? 'Backups' : 'Set up backups'}</DropdownMenuItem>}
          {s.actions.includes('stop') && running && (<>
            {(s.deployApp || s.backup) && <DropdownMenuSeparator />}
            <DropdownMenuItem variant="destructive" disabled={busy} onClick={() => onAction(s, 'stop')}><Square />Stop service</DropdownMenuItem>
          </>)}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
