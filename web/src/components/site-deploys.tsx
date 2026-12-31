import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ExternalLink, GitBranch, Link2, Loader2, RefreshCw, Rocket, ScrollText, Settings2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { JobDialog } from '@/components/job-dialog'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { fmtAgo } from '@/lib/format'

interface Commit { sha: string; date: string; subject: string }
interface Repo extends Commit { branch: string; upstream: string; dirty: number; ahead: number; behind: number; incoming: Commit[] }
interface Site {
  id: string; hosts: { host: string; tls: boolean }[]; label: string; via: 'self' | 'vpsctl' | 'runner' | 'git' | 'none' | 'unknown'
  dir: string | null; root: string | null; port: number | null; service: string | null; job: string | null
  git: Repo | null; checkedAt: number | null; fetchError: string | null; blocked: string | null; backup?: boolean
  release?: { sha: string; subject: string; ts: number; by: string } | null
  link?: { dir: string; build: string; migrate: string; output: string }; deployed?: { sha: string; ts: number } | null
}
interface Suggestion { repos: string[]; dir: string; build: string; migrate: string; output: string; needsOutput: boolean }
type Result = { ok?: boolean; job?: string; error?: string }

const post = (path: string, body: unknown = {}) => api<Result>(path, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.data, () => ({ error: 'Request failed' }) as Result)
const commits = (n: number) => `${n} new commit${n === 1 ? '' : 's'}`
/** Pulled (or committed) on the server since the last deploy from here, so the folder is newer than what is live. */
const undeployed = (s: Site) => s.via === 'git' && !!s.git && (!s.deployed || !s.deployed.sha.startsWith(s.git.sha))
const upToDate = (s: Site) => !!s.git && !!s.checkedAt && !s.fetchError && !s.git.behind && !undeployed(s)

function Status({ s }: { s: Site }) {
  if (s.job) return <Badge variant="secondary" className="gap-1.5 bg-sky-500/15 text-sky-500"><Loader2 className="animate-spin" />Deploying</Badge>
  if (!s.git) return null
  if (s.git.behind) return <Badge variant="secondary" className="bg-amber-500/15 text-amber-500">{commits(s.git.behind)}</Badge>
  if (s.fetchError) return <Badge variant="secondary" className="bg-red-500/15 text-red-500" title={s.fetchError}>Could not check</Badge>
  if (!s.checkedAt) return <Badge variant="secondary" className="text-muted-foreground">Checking…</Badge>
  if (undeployed(s)) return <Badge variant="secondary" className="bg-amber-500/15 text-amber-500">{s.deployed ? 'Pulled, not deployed' : 'Not deployed from here yet'}</Badge>
  return <Badge variant="secondary" className="bg-emerald-500/15 text-emerald-500">Up to date</Badge>
}

function Version({ s }: { s: Site }) {
  const muted = 'text-xs text-muted-foreground'
  if (s.via === 'self') return <div className={muted}>This dashboard. Update it from a terminal.</div>
  if (s.via === 'none') return <div className={muted}>{s.root ? <>Static files in <span className="font-mono">{s.root}</span></> : s.label}, not linked to a git project yet</div>
  if (s.git) return <div className={`${muted} flex min-w-0 items-center gap-1.5`}><GitBranch className="size-3 shrink-0" /><span className="shrink-0">{s.git.branch || 'pinned'}</span><span className="shrink-0 font-mono">{s.git.sha}</span><span className="truncate" title={s.git.subject}>{s.git.subject}</span><span className="shrink-0">{fmtAgo(Date.parse(s.git.date))}</span></div>
  if (s.via === 'runner') return <div className={`${muted} truncate`}>{s.release ? <>{s.release.sha && <span className="font-mono">{s.release.sha} </span>}{s.release.subject || 'Deployed'} {fmtAgo(s.release.ts)}, built on {s.release.by}</> : 'Not deployed yet'}</div>
  return null
}

function DeployDialog({ s, onClose, onStarted }: { s: Site; onClose: () => void; onStarted: (job: string) => void }) {
  const [busy, setBusy] = useState(false)
  const again = upToDate(s), g = s.git
  async function go() {
    setBusy(true); const r = await post(`/api/sites/${s.id}/deploy`, { force: again }); setBusy(false)
    if (r.job) { onStarted(r.job); onClose() } else toast.error(r.error || 'Deploy failed')
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{again ? 'Deploy again' : 'Pull and deploy'}: {s.hosts[0].host}</DialogTitle>
          <DialogDescription>
            {s.via === 'runner' ? 'The runner fetches the newest pushed commit of the default branch, builds it and uploads the result.'
              : again ? 'The newest commit is already here. This builds it again and puts it live.'
              : <>Pulls the newest commits of <span className="font-mono">{g?.upstream}</span>, builds them on this server and puts them live.</>}
          </DialogDescription>
        </DialogHeader>
        {!!g?.incoming.length && (
          <div className="space-y-1.5">
            <div className="text-sm font-medium">{commits(g.behind)}</div>
            <ul className="max-h-48 space-y-1 overflow-auto rounded-lg bg-muted/60 p-3 text-xs">
              {g.incoming.map((c) => <li key={c.sha} className="flex gap-2"><span className="shrink-0 font-mono text-muted-foreground">{c.sha}</span><span className="min-w-0 break-words">{c.subject}</span></li>)}
              {g.behind > g.incoming.length && <li className="text-muted-foreground">and {g.behind - g.incoming.length} more</li>}
            </ul>
          </div>
        )}
        {g && (g.dirty > 0 || g.ahead > 0 || !g.branch || s.fetchError) && (
          <div className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-500">
            {s.fetchError && <div>Could not check for new commits: {s.fetchError}</div>}
            {g.dirty > 0 && <div>{g.dirty} uncommitted file{g.dirty === 1 ? '' : 's'} on the server will be built in as {g.dirty === 1 ? 'it is' : 'they are'}, and may block the pull.</div>}
            {g.ahead > 0 && <div>{g.ahead} commit{g.ahead === 1 ? '' : 's'} on the server {g.ahead === 1 ? 'is' : 'are'} not pushed.{g.behind > 0 && ' With new commits on both sides the pull will fail until you merge them.'}</div>}
            {!g.branch && <div>Pinned to a version. This returns to the main branch.</div>}
          </div>
        )}
        {s.link?.migrate && !s.backup && <p className="text-xs text-amber-500">Runs a database migration, and no backups are set up for this service. Take one first if the data matters.</p>}
        <p className="text-xs text-muted-foreground">{s.backup && 'The database is backed up first. '}If the new version doesn’t come up, the previous one goes back live.{(s.link?.migrate || s.via !== 'git') && s.service && ' Database migrations are not undone.'}</p>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={go}>{busy ? <Loader2 className="animate-spin" /> : <Rocket />}{again ? 'Deploy again' : 'Pull and deploy'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function LinkDialog({ s, onClose }: { s: Site; onClose: () => void }) {
  const [hint, setHint] = useState<Suggestion | null>(null)
  const [form, setForm] = useState(s.link ?? { dir: '', build: '', migrate: '', output: '' })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }))
  /** Load the prefill for a folder; the first call also guesses the folder. */
  async function suggest(dir: string, fill: boolean) {
    try {
      const { status, data } = await api<Suggestion>(`/api/sites/${s.id}/suggest?dir=${encodeURIComponent(dir)}`)
      if (status !== 200) return
      setHint(data); if (fill) setForm({ dir: data.dir || dir, build: data.build, migrate: data.migrate, output: data.output })
    } catch { toast.error('Could not look at the projects on the server') }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { suggest(s.link?.dir ?? '', !s.link) }, [s.id])
  async function send(action: 'link' | 'unlink') {
    setBusy(true); const r = await post(`/api/sites/${s.id}/${action}`, form); setBusy(false)
    if (r.ok) { toast.success(action === 'link' ? 'Project linked' : 'Project unlinked'); onClose() } else toast.error(r.error || 'Could not save')
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Project behind {s.hosts[0].host}</DialogTitle>
          <DialogDescription>Choose the git checkout on this server and how to build it. Nothing is deployed until you press Pull and deploy.</DialogDescription>
        </DialogHeader>
        {!hint ? <Skeleton className="h-40 rounded-lg" /> : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="site-dir">Project folder</Label>
              <Input id="site-dir" list="site-repos" className="font-mono" value={form.dir} onChange={set('dir')} onBlur={() => form.dir && form.dir !== hint.dir && suggest(form.dir, true)} placeholder="/home/you/projects/my-site" />
              {form.dir && !hint.dir && <p className="text-xs text-amber-500">No such folder on the server.</p>}
              <datalist id="site-repos">{hint.repos.map((r) => <option key={r} value={r} />)}</datalist>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="site-build">Build command</Label>
              <Input id="site-build" className="font-mono" value={form.build} onChange={set('build')} placeholder="npm ci && npm run build" />
            </div>
            {s.service ? (
              <div className="space-y-1.5">
                <Label htmlFor="site-migrate">Migration command</Label>
                <Input id="site-migrate" className="font-mono" value={form.migrate} onChange={set('migrate')} placeholder="Leave empty if there is none" />
                <p className="text-xs text-muted-foreground">Runs after the build. Then <span className="font-mono">{s.service}</span> restarts.</p>
              </div>
            ) : hint.needsOutput && (
              <div className="space-y-1.5">
                <Label htmlFor="site-output">Build output folder</Label>
                <Input id="site-output" className="font-mono" value={form.output} onChange={set('output')} placeholder="dist" />
                <p className="text-xs text-muted-foreground">Copied to <span className="font-mono">{s.root}</span>. Files already there that the build doesn’t replace stay.</p>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          {s.link && <Button variant="ghost" className="text-red-500 sm:mr-auto" disabled={busy} onClick={() => send('unlink')}>Unlink</Button>}
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !hint?.dir || form.dir !== hint.dir} onClick={() => send('link')}>{busy ? <Loader2 className="animate-spin" /> : <Link2 />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Every domain on this server with the project behind it, and a button to put its newest version live. */
export function SiteDeploys() {
  const { data, error, reload } = usePoll<{ sites: Site[] }>('/api/sites', 10000)
  const [open, setOpen] = useState<{ kind: 'deploy' | 'link'; id: string } | null>(null)
  const [job, setJob] = useState<string | null>(null); const [checking, setChecking] = useState(false)
  const sel = open && data?.sites.find((s) => s.id === open.id)
  const close = () => { setOpen(null); reload() }
  async function check() { setChecking(true); try { await api('/api/sites?fresh=1'); await reload() } catch { toast.error('Could not check for updates') } setChecking(false) }
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-semibold">Projects</h2>
        <Button size="sm" variant="outline" className="ml-auto" disabled={checking || !data} onClick={check}><RefreshCw className={checking ? 'animate-spin' : ''} />Check for updates</Button>
      </div>
      <Card className="gap-0 divide-y py-0">
        {!data ? (error ? <p className="px-4 py-6 text-sm text-red-500">{error}</p> : <Skeleton className="m-4 h-24" />) : !data.sites.length ? <p className="px-4 py-6 text-sm text-muted-foreground">No domains are served from this machine yet.</p> : data.sites.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
            <div className="min-w-0 flex-1 basis-64 space-y-0.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {s.hosts.map((h) => <a key={h.host} href={`${h.tls ? 'https' : 'http'}://${h.host}`} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 font-mono text-sm font-medium hover:underline"><span className="truncate">{h.host}</span><ExternalLink className="size-3 shrink-0 text-muted-foreground" /></a>)}
                <Status s={s} />
              </div>
              <Version s={s} />
              {s.blocked && <div className="text-xs text-amber-500">{s.blocked}</div>}
            </div>
            <div className="flex items-center gap-1.5">
              {s.job ? <Button size="sm" variant="outline" onClick={() => setJob(s.job)}><ScrollText />Follow</Button>
                : s.via === 'none' ? <Button size="sm" variant="outline" onClick={() => setOpen({ kind: 'link', id: s.id })}><Link2 />Link project</Button>
                : s.via !== 'self' && s.via !== 'unknown' && <Button size="sm" variant={upToDate(s) || s.blocked ? 'outline' : 'default'} disabled={!!s.blocked} onClick={() => setOpen({ kind: 'deploy', id: s.id })}><Rocket />{upToDate(s) ? 'Deploy again' : 'Pull and deploy'}</Button>}
              {s.via === 'git' && !s.job && <Button size="icon-sm" variant="ghost" aria-label={`Deploy settings of ${s.hosts[0].host}`} onClick={() => setOpen({ kind: 'link', id: s.id })}><Settings2 /></Button>}
            </div>
          </div>
        ))}
      </Card>
      {sel && open.kind === 'deploy' && <DeployDialog s={sel} onClose={close} onStarted={setJob} />}
      {sel && open.kind === 'link' && <LinkDialog s={sel} onClose={close} />}
      <JobDialog jobId={job} onClose={() => { setJob(null); reload() }} onFinished={() => reload()} />
    </div>
  )
}
