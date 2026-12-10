import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { CheckCircle2, CircleSlash, FileText, ListChecks, Loader2, Play, Plus, RotateCw, Square, Trash2, XCircle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { fmtT } from '@/lib/format'
import { cn } from '@/lib/utils'

interface Task { id: string; name: string; command: string; cwd: string; notify: boolean; pid: number | null; started: number; ended: number | null; exit: number | null; status: 'running' | 'done' | 'failed' | 'stopped' | 'lost'; logSize: number }
interface Data { tasks: Task[]; home: string }

// eslint-disable-next-line no-control-regex
const clean = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '')

const TONE: Record<Task['status'], string> = { running: 'bg-sky-500/15 text-sky-500', done: 'bg-emerald-500/15 text-emerald-500', failed: 'bg-red-500/15 text-red-500', stopped: 'bg-muted text-muted-foreground', lost: 'bg-amber-500/15 text-amber-500' }
function StatusBadge({ t }: { t: Task }) {
  const I = t.status === 'running' ? Loader2 : t.status === 'done' ? CheckCircle2 : t.status === 'stopped' ? CircleSlash : XCircle
  return <Badge variant="secondary" className={cn('h-6 gap-1.5 px-2.5 font-semibold capitalize', TONE[t.status])}><I className={cn('size-3.5', t.status === 'running' && 'animate-spin')} />{t.status === 'failed' ? `failed · ${t.exit}` : t.status}</Badge>
}

function LogDialog({ task, onClose }: { task: Task | null; onClose: () => void }) {
  const [text, setText] = useState(''); const [more, setMore] = useState(false)
  const off = useRef(-1); const pre = useRef<HTMLPreElement>(null); const stick = useRef(true)
  const id = task?.id
  useEffect(() => {
    setText(''); setMore(false); off.current = -1; stick.current = true
    if (!id) return
    let stop = false
    const tick = async () => {
      let status = 'running'
      try {
        const { data } = await api<{ text: string; offset: number; truncatedStart: boolean; status: string }>(`/api/tasks/${id}/log?from=${off.current}`)
        if (stop) return
        if (off.current < 0) setMore(data.truncatedStart)
        if (data.text) setText((t) => (t + clean(data.text)).slice(-400000))
        off.current = data.offset; status = data.status
      } catch { /* retry */ }
      if (!stop) setTimeout(tick, status === 'running' ? 1000 : 4000)
    }
    tick()
    return () => { stop = true }
  }, [id])
  useEffect(() => { const e = pre.current; if (e && stick.current) e.scrollTop = e.scrollHeight }, [text])
  return (
    <Dialog open={!!task} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-3 sm:max-w-4xl">
        <DialogHeader><DialogTitle className="flex items-center gap-2">{task?.name}{task && <StatusBadge t={task} />}</DialogTitle><DialogDescription className="truncate font-mono text-xs">{task?.command}</DialogDescription></DialogHeader>
        <pre ref={pre} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 }} className="min-h-64 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#0b0d10] p-3 font-mono text-xs leading-relaxed text-[#e6e8eb]">{more ? '…(earlier output not shown)\n' : ''}{text || (task?.status === 'running' ? 'Waiting for output…' : 'No output.')}</pre>
        <div className="flex items-center justify-between text-xs text-muted-foreground"><span>Live — follows new output while this is open.</span><Button variant="outline" size="sm" onClick={onClose}>Close</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function NewDialog({ open, home, onClose, onStarted }: { open: boolean; home: string; onClose: () => void; onStarted: (id: string) => void }) {
  const [command, setCommand] = useState(''); const [name, setName] = useState(''); const [cwd, setCwd] = useState(''); const [notify, setNotify] = useState(true); const [busy, setBusy] = useState(false)
  async function go() {
    setBusy(true)
    const { data } = await api<{ id?: string; error?: string }>('/api/tasks', { method: 'POST', body: JSON.stringify({ command, name, cwd: cwd || home, notify }) })
    setBusy(false)
    if (data.id) { onStarted(data.id); onClose(); setCommand(''); setName('') } else toast.error(data.error || 'Could not start')
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>New background task</DialogTitle><DialogDescription>Runs a shell command on the server, detached from your browser. Output is saved; you’ll be notified when it ends.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <Textarea autoFocus rows={3} placeholder={'npm run build && npm test\n(multi-line scripts are fine)'} value={command} onChange={(e) => setCommand(e.target.value)} className="font-mono text-sm" aria-label="Command" />
          <div className="grid gap-2 sm:grid-cols-2">
            <Input placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" />
            <Input placeholder={`Folder (default ${home})`} value={cwd} onChange={(e) => setCwd(e.target.value)} className="font-mono" aria-label="Folder" />
          </div>
          <label className="flex items-center gap-2 text-sm"><Switch checked={notify} onCheckedChange={setNotify} />Add an alert when it finishes or fails</label>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!command.trim() || busy} onClick={go}>{busy ? <Loader2 className="animate-spin" /> : <Play />}Start</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default function Tasks() {
  const { data, reload } = usePoll<Data>('/api/tasks', 3000)
  const [create, setCreate] = useState(false); const [log, setLog] = useState<string | null>(null)
  const logTask = data?.tasks.find((t) => t.id === log) ?? null
  const running = data?.tasks.filter((t) => t.status === 'running').length ?? 0
  async function act(t: Task, a: 'stop' | 'rerun' | 'delete') {
    const { data: r } = await api<{ id?: string; error?: string }>(`/api/tasks/${t.id}/${a}`, { method: 'POST', body: '{}' })
    if (r.error) toast.error(r.error); else if (a === 'rerun' && r.id) { setLog(r.id) }
    reload()
  }
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight">Background tasks</h1>
          <p className="text-sm text-muted-foreground">Long-running commands that keep going when you close the browser or restart the dashboard. {running ? `${running} running.` : ''} Need an interactive shell instead? Use <Link className="underline" to="/terminal">Terminal</Link>.</p>
        </div>
        <Button onClick={() => setCreate(true)}><Plus />New task</Button>
      </div>
      {!data ? <Skeleton className="h-40 rounded-xl" /> : !data.tasks.length ? (
        <Card className="items-center gap-2 py-12 text-center"><ListChecks className="size-8 text-muted-foreground" /><div className="font-medium">No tasks yet</div><div className="text-sm text-muted-foreground">Start a build, import, migration or any script and check back later.</div><Button className="mt-2" onClick={() => setCreate(true)}><Plus />New task</Button></Card>
      ) : (
        <div className="grid gap-3">
          {data.tasks.map((t) => (
            <Card key={t.id} className={cn('gap-2 px-5 py-4', t.status === 'failed' && 'border-red-500/40')}>
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1"><div className="truncate font-semibold">{t.name}</div><div className="truncate font-mono text-xs text-muted-foreground" title={t.command}>{t.command.split('\n')[0]}</div></div>
                <StatusBadge t={t} />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span className="font-mono">{t.cwd.replace(data.home, '~')}</span>
                <span>started {new Date(t.started).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                <span>{t.status === 'running' ? 'running for' : 'took'} {fmtT(Math.round(((t.ended ?? Date.now()) - t.started) / 1000))}</span>
                {t.pid && <span>pid {t.pid}</span>}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <Button size="sm" variant="outline" onClick={() => setLog(t.id)}><FileText />Logs</Button>
                {t.status === 'running'
                  ? <Button size="sm" variant="outline" onClick={() => act(t, 'stop')}><Square />Stop</Button>
                  : <Button size="sm" variant="outline" onClick={() => act(t, 'rerun')}><RotateCw />Run again</Button>}
                {t.status !== 'running' && <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label={`Remove ${t.name}`} onClick={() => act(t, 'delete')}><Trash2 className="text-red-500" /></Button>}
              </div>
            </Card>
          ))}
        </div>
      )}
      <NewDialog open={create} home={data?.home ?? ''} onClose={() => setCreate(false)} onStarted={(id) => { setLog(id); reload() }} />
      <LogDialog task={logTask} onClose={() => setLog(null)} />
    </section>
  )
}
