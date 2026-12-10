import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { LayoutGrid, List, Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Card } from '@/components/ui/card'
import { ServiceTable } from '@/components/service-table'
import { ServiceCard, type Action } from '@/components/service-card'
import { LogsDialog } from '@/components/logs-dialog'
import { DeployDialog } from '@/components/deploy-dialog'
import { HistoryDialog } from '@/components/history-dialog'
import { BackupsDialog } from '@/components/backups-dialog'
import { DomainsDialog } from '@/components/domains-dialog'
import { isDown } from '@/components/status-banner'
import { api, type Service } from '@/lib/api'

const COPY: Record<Action, (s: Service) => [string, string, string] | null> = {
  restart: (s) => [`Restart ${s.label}?`, 'The service will be briefly unavailable while it restarts.', 'Restart'],
  stop: (s) => [`Stop ${s.label}?`, 'The service will stay stopped until you start it again.', 'Stop service'],
  deploy: () => null, // handled by DeployDialog (version picker)
  start: () => null,
}

export function ServicesSection({ services, refresh }: { services: Service[] | undefined; refresh: () => void }) {
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const [view, setView] = useState<'cards' | 'table'>(() => { try { return localStorage.getItem('vd-svc-view') === 'table' ? 'table' : 'cards' } catch { return 'cards' } })
  const changeView = (v: 'cards' | 'table') => { setView(v); try { localStorage.setItem('vd-svc-view', v) } catch { /* ignore */ } }
  const [pending, setPending] = useState<Set<string>>(new Set())
  const [confirm, setConfirm] = useState<{ svc: Service; action: Action } | null>(null)
  const [deploySvc, setDeploySvc] = useState<Service | null>(null)
  const [histSvc, setHistSvc] = useState<Service | null>(null)
  const [bakSvc, setBakSvc] = useState<Service | null>(null)
  const [domSvc, setDomSvc] = useState<Service | null>(null)
  const [rollback, setRollback] = useState<{ svc: Service; ref: string } | null>(null)
  const [logSvc, setLogSvc] = useState<Service | null>(null)
  const [output, setOutput] = useState<{ title: string; text: string } | null>(null)

  const list = useMemo(() => (services ?? []).filter((s) =>
    (filter === 'all' || (filter === 'issues' ? isDown(s) : s.group === filter)) &&
    (!q.trim() || (s.label + s.unit + s.domains.map((d) => d.host).join(' ')).toLowerCase().includes(q.trim().toLowerCase()))), [services, filter, q])

  async function run(svc: Service, action: Action, ref = '', extra: { backup?: boolean; rollback?: boolean } = {}) {
    setPending((p) => new Set(p).add(svc.name))
    const id = toast.loading(action === 'deploy' ? `Deploying ${svc.label}${ref ? ' ' + ref : ''}…` : `${action[0].toUpperCase() + action.slice(1)}ing ${svc.label}…`)
    try {
      const { data: r } = await api<{ ok?: boolean; output?: string; error?: string }>(`/api/services/${svc.name}/${action}`, { method: 'POST', body: JSON.stringify({ ...(ref ? { ref } : {}), ...extra }) })
      if (action === 'deploy' && r.output) setOutput({ title: `Deploy · ${svc.label}${ref ? ' · ' + ref : ''} · ${r.ok ? 'finished' : 'failed'}`, text: r.output })
      if (r.error) toast.error(r.error, { id })
      else if (r.ok === false) toast.error(`${svc.label}: ${action} failed`, { id })
      else toast.success(`${svc.label}: ${action} succeeded`, { id })
    } catch (e) { toast.error((e as Error).message, { id }) }
    setPending((p) => { const n = new Set(p); n.delete(svc.name); return n })
    refresh(); setTimeout(refresh, 2000)
  }
  const onAction = (svc: Service, action: Action) => (action === 'deploy' ? setDeploySvc(svc) : COPY[action](svc) ? setConfirm({ svc, action }) : run(svc, action))
  const copy = confirm ? COPY[confirm.action](confirm.svc) : null

  const all = services ?? []
  const down = all.filter(isDown).length
  const counts: Record<string, number> = { all: all.length, apps: all.filter((s) => s.group === 'apps').length, infra: all.filter((s) => s.group === 'infra').length, issues: down }
  const handlers = { onAction, onLogs: setLogSvc, onHistory: setHistSvc, onBackups: setBakSvc, onDomains: setDomSvc }
  const tile = (label: string, value: number, tone = '') => (
    <Card className="gap-1 px-5 py-4"><div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</div><div className={`text-2xl font-semibold tabular-nums ${tone}`}>{services ? value : '–'}</div></Card>
  )

  return (
    <section className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Services</h1>
        <p className="text-sm text-muted-foreground">Monitor, restart and deploy the systemd services running on this machine.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tile('Total', all.length)}
        {tile('Running', all.filter((s) => s.state === 'active').length, 'text-emerald-500')}
        {tile('Need attention', down, down ? 'text-red-500' : '')}
        {tile('Deployable', all.filter((s) => s.deployApp).length)}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={filter} onValueChange={(v) => setFilter(String(v))}>
          <TabsList>
            <TabsTrigger value="all">All <span className="text-muted-foreground">{counts.all}</span></TabsTrigger>
            <TabsTrigger value="apps">Apps <span className="text-muted-foreground">{counts.apps}</span></TabsTrigger>
            <TabsTrigger value="infra">Infrastructure <span className="text-muted-foreground">{counts.infra}</span></TabsTrigger>
            <TabsTrigger value="issues">Issues <span className={down ? 'text-red-500' : 'text-muted-foreground'}>{counts.issues}</span></TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="ml-auto flex w-full items-center gap-2 sm:w-auto">
          <div className="relative flex-1 sm:w-60 sm:flex-none">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input id="svc-search" className="pl-8" placeholder="Search services…  ( / )" aria-label="Search services" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <ToggleGroup variant="outline" value={[view]} onValueChange={(v) => v[0] && changeView(v[0] as 'cards' | 'table')} aria-label="View">
            <ToggleGroupItem value="cards" aria-label="Card view"><LayoutGrid /></ToggleGroupItem>
            <ToggleGroupItem value="table" aria-label="Table view"><List /></ToggleGroupItem>
          </ToggleGroup>
        </div>
      </div>
      {!services ? <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,380px),1fr))]">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-44 rounded-xl" />)}</div>
        : !list.length ? <div className="py-10 text-center text-muted-foreground">{filter === 'issues' ? 'No issues — everything is healthy 🎉' : 'No services match.'}</div>
        : view === 'table' ? <ServiceTable services={list} pending={pending} {...handlers} />
        : <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,380px),1fr))]">{list.map((s) => <ServiceCard key={s.name} svc={s} busy={pending.has(s.name)} down={isDown(s)} {...handlers} />)}</div>}

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>{copy?.[0]}</AlertDialogTitle><AlertDialogDescription>{copy?.[1]}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant={confirm?.action === 'stop' ? 'destructive' : 'default'} onClick={() => { if (confirm) { const c = confirm; setConfirm(null); run(c.svc, c.action) } }}>{copy?.[2]}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <DeployDialog service={deploySvc} onClose={() => setDeploySvc(null)} onDeploy={(svc, ref, backup) => { setDeploySvc(null); run(svc, 'deploy', ref, { backup }) }} />
      <HistoryDialog service={histSvc} onClose={() => setHistSvc(null)} onRollback={(svc, ref) => setRollback({ svc, ref })} />
      <BackupsDialog service={bakSvc} onClose={() => setBakSvc(null)} />
      <DomainsDialog service={domSvc} onClose={() => setDomSvc(null)} onChanged={refresh} />
      <AlertDialog open={!!rollback} onOpenChange={(o) => !o && setRollback(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Roll back {rollback?.svc.label}?</AlertDialogTitle><AlertDialogDescription>Redeploys <span className="font-mono">{rollback?.ref}</span> and restarts the service. A database backup is taken first. Database migrations are not undone.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => { if (rollback) { const r = rollback; setRollback(null); setHistSvc(null); run(r.svc, 'deploy', r.ref, { rollback: true }) } }}>Roll back</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <LogsDialog service={logSvc} output={output} onClose={() => { setLogSvc(null); setOutput(null) }} />
    </section>
  )
}
