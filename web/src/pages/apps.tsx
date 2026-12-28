import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Copy, Database, DatabaseZap, ExternalLink, Eye, EyeOff, KeyRound, Laptop, Loader2, Package, Plus, Rocket, ScrollText, Trash2, Undo2, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { JobDialog } from '@/components/job-dialog'
import { PageHeader } from '@/components/page-header'
import { useDashboard } from '@/hooks/use-dashboard'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { fmtAgo, fmtB, fmtPct, fmtT, fmtWhen, toneBar, toneClass } from '@/lib/format'
import { cn } from '@/lib/utils'

type DbType = 'postgres' | 'sqlite'
interface Db { type: DbType | null; name: string | null; port: number | null; url: string | null; overridden: boolean; size: number | null; postgres: { version: string; port: number } | null; migrate: string | null }
interface Release { id: string; ts: number; by: string; meta: { sha: string; branch: string; subject: string; dirty: boolean } | null }
interface App { name: string; port: number; current: string | null; path: string; state: string | null; database: DbType | null; domains: { host: string; kind: string; tls: boolean }[]; releases: Release[] }
interface Spec { os: string; model: string; cpu: string; cores: string; gpu: string; node: string; threads: number | null; memory: number | null }
interface Load { cpu: number | null; avg: number[]; uptime: number | null; memUsed: number | null; swapUsed: number | null; swapTotal: number | null; diskTotal: number | null; diskFree: number | null }
interface Runner { id: string; name: string; platform: string; arch: string; lastSeen: number; apps: string[]; online: boolean; spec?: Spec; statsOff?: boolean; load: Load | null }
interface Data { apps: App[]; postgres: { version: string; port: number } | null; runners: Runner[]; active: Record<string, { id: string; state: 'pending' | 'building' | 'deploying' }> }
type Result = { ok?: boolean; job?: string; error?: string }

const post = (path: string, body: unknown = {}) => api<Result>(path, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.data, () => ({ error: 'Request failed' }) as Result)
const OS: Record<string, string> = { darwin: 'macOS', linux: 'Linux' }
const STEP = { pending: 'Waiting for runner', building: 'Building', deploying: 'Going live' }

/** A command to copy. `secret` is the part of it to keep off the screen; Copy always copies the real thing. */
function Command({ children, secret }: { children: string; secret?: string }) {
  const [shown, setShown] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(children); toast.success('Copied to clipboard') } catch { toast.error('Copy failed') } }
  return (
    <div className="flex items-start gap-2 rounded-lg bg-muted/60 p-3">
      <code className="min-w-0 flex-1 font-mono text-xs leading-relaxed break-all">
        {/* placeholder characters under the blur, so a screenshot can't be sharpened back into the token */}
        {secret && !shown ? <>{children.split(secret)[0]}<span aria-label="hidden" className="blur-[4px] select-none">{'•'.repeat(secret.length)}</span>{children.split(secret)[1]}</> : children}
      </code>
      {secret && <Button size="icon-sm" variant="ghost" aria-label={shown ? 'Hide secret' : 'Show secret'} onClick={() => setShown(!shown)}>{shown ? <EyeOff /> : <Eye />}</Button>}
      <Button size="icon-sm" variant="ghost" aria-label="Copy" onClick={copy}><Copy /></Button>
    </div>
  )
}

function Meter({ label, pct, detail }: { label: string; pct: number | null; detail: string }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs"><span className="text-muted-foreground">{label}</span><span className={cn('font-medium tabular-nums', pct != null && toneClass(pct))}>{pct == null ? '—' : fmtPct(pct)}</span></div>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct == null ? undefined : Math.round(pct)} className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={cn('h-full rounded-full transition-[width]', toneBar(pct ?? 0))} style={{ width: `${pct ?? 0}%` }} /></div>
      <div className="text-xs text-muted-foreground tabular-nums">{detail}</div>
    </div>
  )
}

/** Specs and current load of a runner's machine. Specs stay visible while it is offline. */
function Machine({ runner: { spec, load, online, statsOff } }: { runner: Runner }) {
  const off = statsOff && <p className="text-xs text-muted-foreground">Live load is turned off. To turn it on, run <span className="font-mono">vpsdash stats on</span> on this machine.</p>
  if (!spec && off) return off
  if (!spec) return online ? <p className="text-xs text-muted-foreground">To see this machine’s specs and load, run <span className="font-mono">vpsdash update</span> on it.</p> : null
  const share = (used: number | null, total: number | null) => (used == null || !total ? null : Math.min(100, (100 * used) / total))
  const facts = [
    ['Model', spec.model], ['System', spec.os], ['Processor', [spec.cpu, spec.cores || (spec.threads && `${spec.threads} threads`)].filter(Boolean).join(', ')],
    ['Graphics', spec.gpu], ['Memory', spec.memory && fmtB(spec.memory)], ['Node.js', spec.node], ['Up for', load?.uptime != null && fmtT(Math.round(load.uptime))],
  ].filter(([, v]) => v)
  const diskUsed = load?.diskTotal != null && load.diskFree != null ? load.diskTotal - load.diskFree : null
  return (
    <div className="space-y-4">
      {off}
      {load && (
        <div className="grid gap-x-6 gap-y-4 sm:grid-cols-3">
          <Meter label="CPU" pct={load.cpu} detail={`Load ${load.avg.map((v) => v.toFixed(1)).join(', ')}${spec.threads ? ` on ${spec.threads} threads` : ''}`} />
          <Meter label="Memory" pct={share(load.memUsed, spec.memory)} detail={`${fmtB(load.memUsed)} of ${fmtB(spec.memory)}${load.swapUsed ? `, ${fmtB(load.swapUsed)} swap` : ''}`} />
          <Meter label="Disk" pct={share(diskUsed, load.diskTotal)} detail={`${fmtB(load.diskFree)} free of ${fmtB(load.diskTotal)}`} />
        </div>
      )}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-xs sm:grid-cols-3">
        {facts.map(([k, v]) => <div key={k as string} className="min-w-0"><dt className="text-muted-foreground">{k}</dt><dd className="break-words">{v}</dd></div>)}
      </dl>
    </div>
  )
}

function AddRunner({ open, onClose, runners }: { open: boolean; onClose: () => void; runners: Runner[] }) {
  const [token, setToken] = useState(''); const [known, setKnown] = useState<string[]>([])
  useEffect(() => {
    if (!open) return
    setToken(''); setKnown(runners.map((r) => r.id))
    api<{ token?: string }>('/api/runners/token', { method: 'POST', body: '{}' }).then(({ data }) => setToken(data.token ?? '')).catch(() => toast.error('Could not create a token'))
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const joined = open && token ? runners.find((r) => !known.includes(r.id)) : undefined
  const url = window.location.origin
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>Add a runner</DialogTitle><DialogDescription>Run this in a terminal on the machine that should build your apps, such as your Mac. It needs Node.js 20 or newer.</DialogDescription></DialogHeader>
        {token ? <Command secret={token}>{`curl -fsSL ${url}/cli/install.sh | sh -s -- --url ${url} --token ${token}`}</Command> : <Skeleton className="h-16 rounded-lg" />}
        <p className="text-xs text-muted-foreground">The token works once and expires in an hour. A registered runner can deploy code to this server, so only add machines you trust.</p>
        <p className="text-sm">Then, in your project folder:</p>
        <Command>vpsdash deploy</Command>
        <DialogFooter className="items-center sm:justify-between">
          <span role="status" className="flex items-center gap-2 text-sm text-muted-foreground">{joined ? <span className="font-medium text-emerald-500">{joined.name} is connected</span> : <><Loader2 className="size-3.5 animate-spin" />Waiting for the runner…</>}</span>
          <Button variant={joined ? 'default' : 'outline'} onClick={onClose}>{joined ? 'Done' : 'Close'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DeployDialog({ app, onClose, onStarted }: { app: App; onClose: () => void; onStarted: (job: string) => void }) {
  const [ref, setRef] = useState(''); const [busy, setBusy] = useState(false)
  async function go() {
    setBusy(true); const r = await post(`/api/apps/${app.name}/deploy`, { ref }); setBusy(false)
    if (r.job) { onStarted(r.job); onClose() } else toast.error(r.error || 'Deploy failed')
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Deploy {app.name}</DialogTitle><DialogDescription>The runner fetches this version from git, builds it and uploads the result. Unpushed work isn’t included; use <span className="font-mono">vpsdash deploy</span> for that.</DialogDescription></DialogHeader>
        <Input autoFocus value={ref} onChange={(e) => setRef(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !busy && go()} placeholder="Branch, tag or commit (default branch if empty)" aria-label="Branch, tag or commit" className="font-mono" />
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={go}>{busy ? <Loader2 className="animate-spin" /> : <Rocket />}Deploy</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EnvDialog({ app, onClose }: { app: App; onClose: () => void }) {
  const [text, setText] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  useEffect(() => { api<{ text: string }>(`/api/apps/${app.name}/env`).then(({ data }) => setText(data.text ?? '')).catch(() => toast.error('Could not load the environment')) }, [app.name])
  async function go(restart: boolean) {
    setBusy(true)
    let r = await post(`/api/apps/${app.name}/env`, { text }); if (r.ok && restart) r = await post(`/api/services/${app.name}/restart`)
    setBusy(false)
    if (r.ok) { toast.success(restart ? 'Saved and restarted' : 'Saved'); onClose() } else toast.error(r.error || 'Saving failed')
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>Environment of {app.name}</DialogTitle><DialogDescription>One KEY=value per line. Stored only on this server and kept across deploys. PORT is set to {app.port} for you.</DialogDescription></DialogHeader>
        <Textarea rows={12} spellCheck={false} disabled={text === null} value={text ?? ''} onChange={(e) => setText(e.target.value)} placeholder={'DATABASE_URL=postgres://…\nSESSION_SECRET=…'} aria-label="Environment variables" className="max-h-[50vh] font-mono text-xs" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant={app.current ? 'outline' : 'default'} disabled={busy || text === null} onClick={() => go(false)}>Save</Button>
          {app.current && <Button disabled={busy || text === null} onClick={() => go(true)}>{busy && <Loader2 className="animate-spin" />}Save and restart</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DatabaseDialog({ app, onClose, onStarted }: { app: App; onClose: () => void; onStarted: (job: string) => void }) {
  const { data: d, error, reload } = usePoll<Db>(`/api/apps/${app.name}/database`); const [busy, setBusy] = useState(false)
  async function add(type: DbType) { setBusy(true); const r = await post(`/api/apps/${app.name}/database`, { type }); setBusy(false); if (r.ok) { toast.success('Database created'); reload() } else toast.error(r.error || 'Could not create the database') }
  async function migrate() { setBusy(true); const r = await post(`/api/apps/${app.name}/migrate`); setBusy(false); if (r.job) { onStarted(r.job); onClose() } else toast.error(r.error || 'Could not start') }
  const password = d?.url?.match(/:([0-9a-f]{20,})@/)?.[1]
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>Database of {app.name}</DialogTitle><DialogDescription>{d?.type ? <>{d.type === 'postgres' ? 'PostgreSQL' : 'SQLite'} on this server{d.size != null && `, ${fmtB(d.size)}`}. The app gets the address as <span className="font-mono">DATABASE_URL</span>.</> : 'Give this app a database on this server. The address is passed to it as DATABASE_URL.'}</DialogDescription></DialogHeader>
        {error && <p className="text-sm text-red-500">{error}</p>}
        {!d ? !error && <Skeleton className="h-16 rounded-lg" /> : d.type ? (
          <>
            {d.url && <Command secret={password}>{d.url}</Command>}
            {d.overridden && <p className="text-sm text-amber-500">Not used right now: DATABASE_URL in the app’s environment overrides it.</p>}
            {d.type === 'postgres' && <p className="text-xs text-muted-foreground">Only reachable on the server itself. From your Mac, open a tunnel with <span className="font-mono">ssh -L 5433:127.0.0.1:{d.port} you@server</span> and use port 5433.</p>}
            <p className="text-sm text-muted-foreground">{d.migrate ? <>Every deploy takes a backup, then runs <span className="font-mono text-foreground">{d.migrate}</span>.</> : <>No migrations set. Add a <span className="font-mono">"migrate"</span> command to vpsdash.json to run them on every deploy.</>}</p>
          </>
        ) : (
          <div className="space-y-2 text-sm">
            {d.overridden && <p className="text-muted-foreground">This app uses the DATABASE_URL from its environment. Remove that first to use a database here.</p>}
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || d.overridden || !d.postgres} onClick={() => add('postgres')}><Database />PostgreSQL</Button>
              <Button variant="outline" disabled={busy || d.overridden} onClick={() => add('sqlite')}><Database />SQLite</Button>
            </div>
            {!d.postgres && <p className="text-xs text-muted-foreground">PostgreSQL isn’t installed yet. Install it at the bottom of the Apps page.</p>}
            {app.current && <p className="text-xs text-muted-foreground">Restart the app afterwards so it sees the new address.</p>}
          </div>
        )}
        <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button>{d?.migrate && <Button disabled={busy} onClick={migrate}>{busy ? <Loader2 className="animate-spin" /> : <DatabaseZap />}Back up and migrate now</Button>}</DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ReleasesDialog({ app, onClose, onStarted }: { app: App; onClose: () => void; onStarted: (job: string) => void }) {
  async function go(release: string) { const r = await post(`/api/apps/${app.name}/rollback`, { release }); if (r.job) { onStarted(r.job); onClose() } else toast.error(r.error || 'Rollback failed') }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>Releases of {app.name}</DialogTitle><DialogDescription>Switching back takes a few seconds and doesn’t rebuild. Files, environment and database stay as they are now.</DialogDescription></DialogHeader>
        <ul className="divide-y">
          {app.releases.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">{r.meta?.sha && <span className="mr-1.5 font-mono text-xs text-muted-foreground">{r.meta.sha}{r.meta.dirty && '*'}</span>}{r.meta?.subject || r.id}</div>
                <div className="text-xs text-muted-foreground">{fmtWhen(r.ts)}, built on {r.by}</div>
              </div>
              {r.id === app.current ? <Badge variant="secondary" className="bg-emerald-500/15 text-emerald-500">Live</Badge> : <Button size="sm" variant="outline" onClick={() => go(r.id)}><Undo2 />Switch to this</Button>}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}

function ConfirmDelete({ title, name, children, onClose, onConfirm }: { title: string; name: string; children: ReactNode; onClose: () => void; onConfirm: (typed: string) => Promise<Result> }) {
  const [typed, setTyped] = useState(''); const [busy, setBusy] = useState(false)
  async function go() { setBusy(true); const r = await onConfirm(typed); setBusy(false); if (r.ok) { toast.success(`${name} removed`); onClose() } else toast.error(r.error || 'Failed') }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{children} Type <span className="font-mono">{name}</span> to confirm.</DialogDescription></DialogHeader>
        <Input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={name} className="font-mono" aria-label="Confirm name" />
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="destructive" disabled={typed !== name || busy} onClick={go}><Trash2 />Delete</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type Open = { kind: 'deploy' | 'env' | 'database' | 'releases' | 'delete'; app: string } | { kind: 'runner'; runner: Runner } | null

export default function Apps() {
  const { data, error, reload } = usePoll<Data>('/api/apps', 3000)
  const { refresh } = useDashboard(); const nav = useNavigate()
  const [adding, setAdding] = useState(false); const [job, setJob] = useState<string | null>(null); const [open, setOpen] = useState<Open>(null)
  const close = () => { setOpen(null); reload() }
  async function installPg() { const r = await post('/api/postgres/install'); if (r.job) setJob(r.job); else toast.error(r.error || 'Could not start') }
  const app = open && open.kind !== 'runner' ? data?.apps.find((a) => a.name === open.app) : undefined
  async function cancel(name: string) { const r = await post(`/api/apps/${name}/cancel`); if (r.ok) toast.success('Canceled'); else toast.error(r.error || 'Cancel failed'); reload() }

  return (
    <section className="space-y-6">
      <PageHeader title="Apps" actions={<Button onClick={() => setAdding(true)}><Plus />Add runner</Button>}>Build web apps on your own machine and run them here. A runner on your Mac does the building; this server gets the finished release.</PageHeader>
      {error && !data && <p className="text-sm text-red-500">{error}</p>}
      {!data ? !error && <div className="grid gap-4 lg:grid-cols-2">{[0, 1].map((i) => <Skeleton key={i} className="h-36 rounded-xl" />)}</div>
        : !data.apps.length ? (
          <Card className="items-center gap-2 px-5 py-12 text-center">
            <Package className="size-8 text-muted-foreground" /><div className="font-medium">No apps yet</div>
            <div className="max-w-md text-sm text-muted-foreground">{data.runners.length ? <>In your project folder on {data.runners[0].name}, run <span className="font-mono">vpsdash deploy</span>.</> : 'Add your Mac as a runner to get started.'}</div>
            {!data.runners.length && <Button className="mt-2" onClick={() => setAdding(true)}><Plus />Add runner</Button>}
          </Card>
        ) : (
          <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,420px),1fr))]">
            {data.apps.map((a) => {
              const cur = a.releases.find((r) => r.id === a.current), act = data.active[a.name]
              const linked = data.runners.filter((r) => r.apps.includes(a.name)), online = linked.some((r) => r.online)
              const host = a.domains.find((d) => d.kind === 'primary')
              return (
                <Card key={a.name} className="gap-3 px-5 py-4">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate leading-tight font-semibold">{a.name}</div>
                      {host ? <a href={`${host.tls ? 'https' : 'http'}://${host.host}`} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><span className="truncate">{host.host}</span><ExternalLink className="size-3 shrink-0" /></a>
                        : <div className="text-xs text-muted-foreground">Port {a.port}{a.current && ', no domain yet'}</div>}
                    </div>
                    {act ? <Badge variant="secondary" className="gap-1.5 bg-sky-500/15 text-sky-500"><Loader2 className="animate-spin" />{STEP[act.state]}</Badge>
                      : <Badge variant="secondary" className={cn(a.state === 'active' ? 'bg-emerald-500/15 text-emerald-500' : a.current && 'bg-red-500/15 text-red-500')}>{!a.current ? 'Not deployed' : a.state === 'active' ? 'Running' : a.state}</Badge>}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {cur ? <>{cur.meta?.sha && <span className="font-mono">{cur.meta.sha}{cur.meta.dirty && '*'} </span>}{cur.meta?.subject ? `${cur.meta.subject} · ` : 'Deployed '}{fmtAgo(cur.ts)}</> : <>Run <span className="font-mono">vpsdash deploy</span> in the project folder.</>}
                  </div>
                  <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t pt-3">
                    {act ? <><Button size="sm" variant="outline" onClick={() => setJob(act.id)}><ScrollText />Follow</Button>{act.state !== 'deploying' && <Button size="sm" variant="outline" onClick={() => cancel(a.name)}><X />Cancel</Button>}</>
                      : <Button size="sm" disabled={!online} title={online ? undefined : linked.length ? `${linked.map((r) => r.name).join(', ')} is offline` : 'No runner has this project linked'} onClick={() => setOpen({ kind: 'deploy', app: a.name })}><Rocket />{online ? 'Deploy' : 'Runner offline'}</Button>}
                    <Button size="sm" variant="outline" onClick={() => setOpen({ kind: 'env', app: a.name })}><KeyRound />Environment</Button>
                    <Button size="sm" variant="outline" onClick={() => setOpen({ kind: 'database', app: a.name })}><Database />Database</Button>
                    {a.releases.length > 0 && <Button size="sm" variant="outline" onClick={() => setOpen({ kind: 'releases', app: a.name })}><Undo2 />Releases</Button>}
                    {a.current && !host && <Button size="sm" variant="outline" onClick={() => nav('/services')}>Add domain</Button>}
                    <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label={`Delete ${a.name}`} onClick={() => setOpen({ kind: 'delete', app: a.name })}><Trash2 className="text-red-500" /></Button>
                  </div>
                </Card>
              )
            })}
          </div>
        )}
      {!!data?.runners.length && (
        <div className="space-y-2">
          <h2 className="font-medium">Runners</h2>
          <Card className="gap-0 divide-y py-0">
            {data.runners.map((r) => (
              <div key={r.id} className="space-y-3 px-5 py-3">
                <div className="flex items-center gap-3">
                  <Laptop className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{r.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{OS[r.platform] ?? r.platform} {r.arch}{r.apps.length > 0 && `, builds ${r.apps.join(', ')}`}</div>
                  </div>
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className={cn('size-1.5 rounded-full', r.online ? 'bg-emerald-500' : 'bg-muted-foreground/50')} />{r.online ? 'Online' : `Last seen ${fmtAgo(r.lastSeen)}`}</span>
                  <Button size="icon-sm" variant="ghost" aria-label={`Remove runner ${r.name}`} onClick={() => setOpen({ kind: 'runner', runner: r })}><Trash2 className="text-red-500" /></Button>
                </div>
                <Machine runner={r} />
              </div>
            ))}
          </Card>
        </div>
      )}
      {data && (
        <div className="space-y-2">
          <h2 className="font-medium">Database server</h2>
          <Card className="flex-row flex-wrap items-center gap-3 px-5 py-3">
            <Database className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1 basis-56">
              <div className="text-sm font-medium">PostgreSQL{data.postgres && ` ${data.postgres.version}`}</div>
              <div className="text-xs text-muted-foreground">{data.postgres ? 'Running. Each app gets its own database and login.' : 'Not installed. Apps can use SQLite without it.'}</div>
            </div>
            {!data.postgres && <Button size="sm" variant="outline" onClick={installPg}>Install PostgreSQL</Button>}
          </Card>
        </div>
      )}
      <AddRunner open={adding} onClose={() => setAdding(false)} runners={data?.runners ?? []} />
      {app && open?.kind === 'deploy' && <DeployDialog app={app} onClose={close} onStarted={setJob} />}
      {app && open?.kind === 'env' && <EnvDialog app={app} onClose={close} />}
      {app && open?.kind === 'database' && <DatabaseDialog app={app} onClose={close} onStarted={setJob} />}
      {app && open?.kind === 'releases' && <ReleasesDialog app={app} onClose={close} onStarted={setJob} />}
      {app && open?.kind === 'delete' && <ConfirmDelete title={`Delete ${app.name}?`} name={app.name} onClose={() => { close(); refresh() }} onConfirm={(confirm) => post(`/api/apps/${app.name}/delete`, { confirm })}>Stops the app and permanently removes <span className="font-mono">{app.path}</span>, including its environment and stored files{app.database && ', and its database'}. Existing backups are kept.</ConfirmDelete>}
      {open?.kind === 'runner' && <ConfirmDelete title={`Remove ${open.runner.name}?`} name={open.runner.name} onClose={close} onConfirm={() => post(`/api/runners/${open.runner.id}/delete`)}>It can no longer deploy to this server. Apps that are already running stay up.</ConfirmDelete>}
      <JobDialog jobId={job} onClose={() => setJob(null)} onFinished={() => { reload(); refresh() }} />
    </section>
  )
}
