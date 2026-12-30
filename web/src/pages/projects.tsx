import { useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { ArrowDownToLine, Download, FolderGit2, GitBranch, GitFork, Loader2, Plus, Settings2, Sparkles, TerminalSquare, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { ClaudeDialog } from '@/components/claude-dialog'
import { JobDialog } from '@/components/job-dialog'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

interface Project {
  name: string; path: string
  git: { branch: string; dirty: number; ahead: number; behind: number; remote: string; sha: string; date: string; subject: string } | null
  setup: { kind: string | null; command: string | null; envExample: string | null; hasEnv: boolean; scripts: string[] }
}
interface Data { root: string; projects: Project[]; gh: { installed: boolean; loggedIn: boolean; account: string | null } }

const ago = (iso: string) => {
  const s = (Date.now() - Date.parse(iso)) / 1000
  return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : s < 86400 * 60 ? `${Math.round(s / 86400)}d ago` : new Date(iso).toLocaleDateString()
}

function CloneDialog({ open, onClose, onStarted }: { open: boolean; onClose: () => void; onStarted: (job: string) => void }) {
  const [repo, setRepo] = useState(''); const [name, setName] = useState(''); const [branch, setBranch] = useState('')
  const [setup, setSetup] = useState(true); const [command, setCommand] = useState(''); const [busy, setBusy] = useState(false)
  async function go() {
    setBusy(true)
    const { data } = await api<{ job?: string; error?: string }>('/api/projects/clone', { method: 'POST', body: JSON.stringify({ repo, name: name || undefined, branch: branch || undefined, setup, command: command || undefined }) })
    setBusy(false)
    if (data.job) { onStarted(data.job); onClose(); setRepo(''); setName(''); setBranch(''); setCommand('') } else toast.error(data.error || 'Clone failed')
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Clone a repository</DialogTitle><DialogDescription>Clones into your projects folder, then installs dependencies. Private repos work when the GitHub CLI is signed in on this server.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <Input autoFocus placeholder="owner/repo  or  https://github.com/owner/repo" value={repo} onChange={(e) => setRepo(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && repo && go()} aria-label="Repository" className="font-mono" />
          <div className="grid grid-cols-2 gap-2">
            <Input placeholder="Folder name (optional)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Folder name" className="font-mono" />
            <Input placeholder="Branch (optional)" value={branch} onChange={(e) => setBranch(e.target.value)} aria-label="Branch" className="font-mono" />
          </div>
          <label className="flex items-center gap-2 text-sm"><Switch checked={setup} onCheckedChange={setSetup} />Run setup after cloning <span className="text-xs text-muted-foreground">(install deps, create .env from example)</span></label>
          {setup && <Input placeholder="Custom setup command (default: auto-detected)" value={command} onChange={(e) => setCommand(e.target.value)} aria-label="Setup command" className="font-mono" />}
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!repo.trim() || busy} onClick={go}>{busy ? <Loader2 className="animate-spin" /> : <Download />}Clone</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function SetupDialog({ p, onClose, onStarted }: { p: Project | null; onClose: () => void; onStarted: (job: string) => void }) {
  const [cmd, setCmd] = useState(''); const [copyEnv, setCopyEnv] = useState(true); const [busy, setBusy] = useState(false)
  const [last, setLast] = useState<string | null>(null)
  if (p && last !== p.name) { setLast(p.name); setCmd(p.setup.command ?? ''); setCopyEnv(true) }
  async function go() {
    if (!p) return; setBusy(true)
    const { data } = await api<{ job?: string; error?: string }>(`/api/projects/${p.name}/setup`, { method: 'POST', body: JSON.stringify({ command: cmd, copyEnv }) })
    setBusy(false)
    if (data.job) { onStarted(data.job); onClose() } else toast.error(data.error || 'Setup failed')
  }
  return (
    <Dialog open={!!p} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Set up {p?.name}</DialogTitle><DialogDescription>{p?.setup.kind ? `Detected a ${p.setup.kind} project.` : 'No project type detected — enter the command to run.'} Runs in the project folder.</DialogDescription></DialogHeader>
        <Input value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="e.g. npm ci && npm run build" className="font-mono" aria-label="Setup command" />
        {p?.setup.envExample && !p.setup.hasEnv && <label className="flex items-center gap-2 text-sm"><Switch checked={copyEnv} onCheckedChange={setCopyEnv} />Create <span className="font-mono">.env</span> from <span className="font-mono">{p.setup.envExample}</span></label>}
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || (!cmd.trim() && !(copyEnv && p?.setup.envExample))} onClick={go}>{busy ? <Loader2 className="animate-spin" /> : <Settings2 />}Run setup</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DeleteDialog({ p, onClose, onDeleted }: { p: Project | null; onClose: () => void; onDeleted: () => void }) {
  const [typed, setTyped] = useState('')
  async function go() {
    if (!p) return
    const { data } = await api<{ ok?: boolean; error?: string }>(`/api/projects/${p.name}/delete`, { method: 'POST', body: JSON.stringify({ confirm: typed }) })
    if (data.ok) { toast.success(`${p.name} deleted`); setTyped(''); onClose(); onDeleted() } else toast.error(data.error || 'Delete failed')
  }
  return (
    <Dialog open={!!p} onOpenChange={(o) => { if (!o) { setTyped(''); onClose() } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Delete {p?.name}?</DialogTitle><DialogDescription>Permanently removes <span className="font-mono">{p?.path}</span> from this server{p?.git?.dirty ? ` — including ${p.git.dirty} uncommitted change(s)` : ''}{p?.git?.ahead ? ` and ${p.git.ahead} unpushed commit(s)` : ''}. Type the project name to confirm.</DialogDescription></DialogHeader>
        <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={p?.name} className="font-mono" aria-label="Confirm project name" />
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="destructive" disabled={typed !== p?.name} onClick={go}><Trash2 />Delete</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default function Projects() {
  const { data, reload } = usePoll<Data>('/api/projects', 20000)
  const nav = useNavigate()
  const [clone, setClone] = useState(false); const [job, setJob] = useState<string | null>(null)
  const [setup, setSetup] = useState<Project | null>(null); const [del, setDel] = useState<Project | null>(null)
  const [claude, setClaude] = useState<string | null>(null)
  const [pulling, setPulling] = useState<string | null>(null)
  async function pull(p: Project) {
    setPulling(p.name)
    const { data } = await api<{ job?: string; error?: string }>(`/api/projects/${p.name}/pull`, { method: 'POST', body: '{}' })
    setPulling(null)
    if (data.job) setJob(data.job); else toast.error(data.error || 'Pull failed')
  }
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight">Projects</h1>
          <p className="text-sm text-muted-foreground">Clone repositories to this server, set them up, and open a terminal in the folder.{data && <> Workspace: <span className="font-mono">{data.root}</span></>}</p>
        </div>
        <Button onClick={() => setClone(true)}><Plus />Clone repository</Button>
      </div>
      {data && (
        <div className={cn('flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm', data.gh.loggedIn ? 'text-muted-foreground' : 'border-amber-500/40 bg-amber-500/5')}>
          <GitFork className="size-4" />
          {data.gh.loggedIn ? <>GitHub CLI signed in as <b className="text-foreground">{data.gh.account}</b> — private repos can be cloned.</> : <>GitHub CLI is not signed in. Public repos work; for private repos open a terminal and run <code className="rounded bg-muted px-1 font-mono text-xs">gh auth login</code>.</>}
          {!data.gh.loggedIn && <Button size="xs" variant="outline" className="ml-auto" onClick={() => nav('/terminal')}><TerminalSquare />Open terminal</Button>}
        </div>
      )}
      {!data ? <div className="grid gap-4 lg:grid-cols-2">{[0, 1].map((i) => <Skeleton key={i} className="h-40 rounded-xl" />)}</div>
        : !data.projects.length ? <Card className="items-center gap-2 py-12 text-center"><FolderGit2 className="size-8 text-muted-foreground" /><div className="font-medium">No projects yet</div><div className="text-sm text-muted-foreground">Clone a repository to get started.</div><Button className="mt-2" onClick={() => setClone(true)}><Plus />Clone repository</Button></Card>
        : <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,420px),1fr))]">
          {data.projects.map((p) => (
            <Card key={p.name} className="gap-3 px-5 py-4">
              <div className="flex items-start gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary"><FolderGit2 className="size-5" /></div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold leading-tight">{p.name}</div>
                  <div className="truncate font-mono text-xs text-muted-foreground">{p.git?.remote ? p.git.remote.replace(/^https:\/\/|\.git$/g, '') : p.path}</div>
                </div>
                {p.setup.kind && <Badge variant="outline" className="h-6 capitalize">{p.setup.kind}</Badge>}
              </div>
              {p.git ? (
                <div className="space-y-1.5 text-sm">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary" className="h-5 gap-1 font-mono text-[11px]"><GitBranch className="size-3" />{p.git.branch}</Badge>
                    {p.git.dirty > 0 && <Badge variant="secondary" className="h-5 bg-amber-500/15 text-[11px] text-amber-500">{p.git.dirty} changed</Badge>}
                    {p.git.ahead > 0 && <Badge variant="secondary" className="h-5 text-[11px]">↑{p.git.ahead}</Badge>}
                    {p.git.behind > 0 && <Badge variant="secondary" className="h-5 text-[11px]">↓{p.git.behind}</Badge>}
                    {!p.git.dirty && !p.git.ahead && !p.git.behind && <span className="text-xs text-muted-foreground">clean</span>}
                  </div>
                  {p.git.sha && <div className="truncate text-xs text-muted-foreground"><span className="font-mono">{p.git.sha}</span> {p.git.subject} · {ago(p.git.date)}</div>}
                </div>
              ) : <div className="text-xs text-muted-foreground">Not a git repository</div>}
              <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t pt-3">
                <Button size="sm" onClick={() => nav(`/terminal?dir=${encodeURIComponent(p.path)}`)}><TerminalSquare />Terminal</Button>
                <Button size="sm" variant="outline" onClick={() => setClaude(p.path)}><Sparkles />Claude</Button>
                <Button size="sm" variant="outline" onClick={() => setSetup(p)}><Settings2 />Setup</Button>
                {p.git && <Button size="sm" variant="outline" disabled={pulling === p.name} onClick={() => pull(p)}>{pulling === p.name ? <Loader2 className="animate-spin" /> : <ArrowDownToLine />}Pull</Button>}
                <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label={`Delete ${p.name}`} onClick={() => setDel(p)}><Trash2 className="text-red-500" /></Button>
              </div>
            </Card>
          ))}
        </div>}
      <CloneDialog open={clone} onClose={() => setClone(false)} onStarted={setJob} />
      <ClaudeDialog open={claude !== null} initialDir={claude ?? ''} onClose={() => setClaude(null)} />
      <SetupDialog p={setup} onClose={() => setSetup(null)} onStarted={setJob} />
      <DeleteDialog p={del} onClose={() => setDel(null)} onDeleted={reload} />
      <JobDialog jobId={job} onClose={() => setJob(null)} onFinished={() => reload()} />
    </section>
  )
}
