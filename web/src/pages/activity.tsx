import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { AlertCircle, CheckCircle2, Clock, Cpu, FileText, GitBranch, ListChecks, Loader2, Package, RefreshCw, ShieldCheck, Upload, DatabaseBackup, MinusCircle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { JobDialog } from '@/components/job-dialog'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { fmtT } from '@/lib/format'
import { cn } from '@/lib/utils'

interface Ev { ts: number; source: string; status: 'ok' | 'failed' | 'info'; title: string; detail: string; ref?: { type: 'job' | 'task'; id: string } }
interface Data {
  running: { jobs: { id: string; title: string; kind: string; who: string; started: number; step: number; steps: number }[]; tasks: { id: string; name: string; command: string; started: number; pid: number }[]; system: { pid: number; elapsed: number; user: string; cmd: string }[] }
  recent: Ev[]
  timers: { unit: string; label: string; important: boolean; next: number | null; last: number | null }[]
  logs: { key: string; label: string }[]
}

const SRC: Record<string, { label: string; icon: typeof Package; group: string }> = {
  updates: { label: 'Updates', icon: Package, group: 'updates' }, apt: { label: 'apt', icon: Package, group: 'updates' },
  certs: { label: 'Certificates', icon: ShieldCheck, group: 'certs' }, backup: { label: 'Backups', icon: DatabaseBackup, group: 'backups' },
  deploy: { label: 'Deploys', icon: Upload, group: 'deploys' }, task: { label: 'Task', icon: ListChecks, group: 'tasks' },
  git: { label: 'Git', icon: GitBranch, group: 'tasks' }, job: { label: 'Job', icon: Cpu, group: 'tasks' },
}
const ago = (ts: number) => { const s = (Date.now() - ts) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : s < 86400 * 14 ? `${Math.round(s / 86400)}d ago` : new Date(ts).toLocaleDateString() }
const inn = (ts: number) => { const s = (ts - Date.now()) / 1000; return s < 0 ? 'due' : s < 3600 ? `in ${Math.max(1, Math.round(s / 60))}m` : s < 86400 ? `in ${Math.round(s / 3600)}h` : `in ${Math.round(s / 86400)}d` }

function LogDialog({ name, onClose }: { name: string | null; onClose: () => void }) {
  const [res, setRes] = useState<{ key: string; label: string; text: string } | null>(null)
  useEffect(() => {
    if (!name) return
    let stop = false
    api<{ label: string; text: string }>(`/api/activity/log?name=${name}`).then(({ data }) => { if (!stop) setRes({ key: name, ...data }) }).catch(() => { if (!stop) setRes({ key: name, label: name, text: 'Could not load.' }) })
    return () => { stop = true }
  }, [name])
  const ready = res?.key === name
  return (
    <Dialog open={!!name} onOpenChange={(o) => { if (!o) { setRes(null); onClose() } }}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-3 sm:max-w-4xl">
        <DialogHeader><DialogTitle>{ready ? res.label : 'Loading…'}</DialogTitle><DialogDescription>Last 200 lines.</DialogDescription></DialogHeader>
        <pre className="min-h-48 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#0b0d10] p-3 font-mono text-[11px] leading-relaxed text-[#e6e8eb]">{ready ? res.text : '…'}</pre>
      </DialogContent>
    </Dialog>
  )
}

export default function ActivityPage() {
  const { data, reload } = usePoll<Data>('/api/activity', 4000)
  const [filter, setFilter] = useState('all')
  const [job, setJob] = useState<string | null>(null)
  const [log, setLog] = useState<string | null>(null)
  const r = data?.running
  const total = r ? r.jobs.length + r.tasks.length + r.system.length : 0
  const recent = (data?.recent ?? []).filter((e) => filter === 'all' || (SRC[e.source]?.group ?? 'tasks') === filter)
  const timers = data?.timers ?? []
  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight">Activity</h1>
          <p className="text-sm text-muted-foreground">Everything happening in the background on this server — updates, certificate renewals, backups, deploys, your tasks — and what’s scheduled next.</p>
        </div>
        <Button variant="outline" size="sm" onClick={reload}><RefreshCw />Refresh</Button>
      </div>

      <div>
        <h2 className="mb-3 flex items-center gap-2 text-[15px] font-semibold">Running now {total > 0 && <Badge variant="secondary" className="bg-sky-500/15 text-sky-500">{total}</Badge>}</h2>
        <Card className="gap-0 py-0">
          {!r ? <Skeleton className="h-16" /> : total === 0 ? <div className="flex items-center gap-2 px-5 py-4 text-sm text-muted-foreground"><CheckCircle2 className="size-4 text-emerald-500" />Nothing running — all quiet.</div> : (<>
            {r.jobs.map((j) => (
              <button key={j.id} onClick={() => setJob(j.id)} className="flex w-full items-center gap-3 border-b px-5 py-3 text-left last:border-0 hover:bg-muted/40">
                <Loader2 className="size-4 animate-spin text-sky-500" />
                <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{j.title}</div><div className="text-xs text-muted-foreground">started by dashboard · {ago(j.started)}{j.steps > 1 ? ` · step ${j.step}/${j.steps}` : ''}</div></div>
                <span className="flex items-center gap-1 text-xs text-muted-foreground"><FileText className="size-3.5" />Output</span>
              </button>
            ))}
            {r.tasks.map((t) => (
              <Link key={t.id} to="/tasks" className="flex items-center gap-3 border-b px-5 py-3 last:border-0 hover:bg-muted/40">
                <Loader2 className="size-4 animate-spin text-sky-500" />
                <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">Task: {t.name}</div><div className="truncate font-mono text-xs text-muted-foreground">{t.command}</div></div>
                <span className="text-xs tabular-nums text-muted-foreground">{fmtT(Math.round((Date.now() - t.started) / 1000))}</span>
              </Link>
            ))}
            {r.system.map((p) => (
              <div key={p.pid} className="flex items-center gap-3 border-b px-5 py-3 last:border-0">
                <Cpu className="size-4 text-amber-500" />
                <div className="min-w-0 flex-1"><div className="truncate font-mono text-xs" title={p.cmd}>{p.cmd}</div><div className="text-xs text-muted-foreground">detected on server · {p.user} · pid {p.pid}</div></div>
                <span className="text-xs tabular-nums text-muted-foreground">{fmtT(p.elapsed)}</span>
              </div>
            ))}
          </>)}
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h2 className="text-[15px] font-semibold">Recent</h2>
            <Tabs value={filter} onValueChange={(v) => setFilter(String(v))} className="ml-auto">
              <TabsList>
                {[['all', 'All'], ['updates', 'Updates'], ['certs', 'Certs'], ['backups', 'Backups'], ['deploys', 'Deploys'], ['tasks', 'Tasks']].map(([v, l]) => <TabsTrigger key={v} value={v}>{l}</TabsTrigger>)}
              </TabsList>
            </Tabs>
          </div>
          <Card className="gap-0 py-1">
            {!data ? <Skeleton className="m-4 h-32" /> : !recent.length ? <div className="px-5 py-6 text-center text-sm text-muted-foreground">Nothing here yet.</div> : recent.map((e, i) => {
              const S = SRC[e.source] ?? SRC.job; const I = e.status === 'ok' ? CheckCircle2 : e.status === 'failed' ? AlertCircle : MinusCircle
              const body = (<>
                <I className={cn('mt-0.5 size-4 shrink-0', e.status === 'ok' ? 'text-emerald-500' : e.status === 'failed' ? 'text-red-500' : 'text-muted-foreground')} />
                <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><span className="truncate text-sm font-medium">{e.title}</span></div>{e.detail && <div className="truncate text-xs text-muted-foreground">{e.detail}</div>}</div>
                <Badge variant="outline" className="hidden h-5 gap-1 text-[10.5px] sm:inline-flex"><S.icon className="size-3" />{S.label}</Badge>
                <span className="w-16 shrink-0 text-right text-xs tabular-nums text-muted-foreground" title={new Date(e.ts).toLocaleString()}>{ago(e.ts)}</span>
              </>)
              const cls = 'flex items-start gap-3 border-b px-5 py-2.5 text-left last:border-0'
              return e.ref?.type === 'job' ? <button key={i} onClick={() => setJob(e.ref!.id)} className={cn(cls, 'w-full hover:bg-muted/40')}>{body}</button>
                : e.ref?.type === 'task' ? <Link key={i} to="/tasks" className={cn(cls, 'hover:bg-muted/40')}>{body}</Link> : <div key={i} className={cls}>{body}</div>
            })}
          </Card>
        </div>

        <div className="space-y-6">
          <div>
            <h2 className="mb-3 text-[15px] font-semibold">Scheduled</h2>
            <Card className="gap-0 py-1">
              {!data ? <Skeleton className="m-4 h-32" /> : timers.slice(0, 12).map((t) => (
                <div key={t.unit} className="flex items-center gap-3 border-b px-5 py-2 last:border-0">
                  <Clock className={cn('size-4 shrink-0', t.important ? 'text-primary' : 'text-muted-foreground')} />
                  <div className="min-w-0 flex-1"><div className={cn('truncate text-sm', t.important && 'font-medium')}>{t.label || t.unit.replace('.timer', '')}</div><div className="truncate text-[11px] text-muted-foreground">last {t.last ? ago(t.last) : 'never'}</div></div>
                  <span className="text-xs tabular-nums text-muted-foreground">{t.next ? inn(t.next) : '—'}</span>
                </div>
              ))}
            </Card>
            <p className="mt-2 text-xs text-muted-foreground">Dashboard schedules: backups every 24 h, certificate and uptime checks, alerts every 30 s.</p>
          </div>
          <div>
            <h2 className="mb-3 text-[15px] font-semibold">System logs</h2>
            <div className="flex flex-wrap gap-2">{data?.logs.map((l) => <Button key={l.key} size="sm" variant="outline" onClick={() => setLog(l.key)}><FileText />{l.label}</Button>)}</div>
          </div>
        </div>
      </div>
      <JobDialog jobId={job} onClose={() => setJob(null)} onFinished={() => reload()} />
      <LogDialog name={log} onClose={() => setLog(null)} />
    </section>
  )
}
