import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { toast } from 'sonner'
import { Loader2, Plus, PlugZap, Power, RefreshCw, Sparkles, X } from 'lucide-react'
import { ClaudeDialog } from '@/components/claude-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

type St = 'connecting' | 'open' | 'closed'
interface Sess { name: string; path: string; attached: number; created: number; preview: string }
interface Dirs { dirs: { label: string; path: string }[]; sessions: Sess[] }

function Term({ dir, session, nonce, onState }: { dir: string; session: string; nonce: number; onState: (s: St) => void }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = host.current; if (!el) return
    const term = new Terminal({ cursorBlink: true, fontSize: 13, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', scrollback: 5000, theme: { background: '#0b0d10', foreground: '#e6e8eb' } })
    const fit = new FitAddon(); term.loadAddon(fit); term.open(el); fit.fit()
    onState('connecting')
    const q = new URLSearchParams({ dir, ...(session ? { session } : {}) })
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/terminal?${q}`)
    ws.binaryType = 'arraybuffer'
    const sendSize = () => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'r', c: term.cols, r: term.rows })) }
    ws.onopen = () => { onState('open'); sendSize(); term.focus() }
    ws.onmessage = (e) => term.write(e.data instanceof ArrayBuffer ? new Uint8Array(e.data) : String(e.data))
    ws.onclose = () => { onState('closed'); term.write('\r\n\x1b[2m[disconnected — the session keeps running on the server]\x1b[0m\r\n') }
    const sub = term.onData((d) => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'i', d })) })
    const ro = new ResizeObserver(() => { try { fit.fit(); sendSize() } catch { /* hidden */ } })
    ro.observe(el)
    return () => { ro.disconnect(); sub.dispose(); ws.onclose = null; ws.close(); term.dispose() }
  }, [dir, session, nonce, onState])
  return <div ref={host} className="h-full w-full" />
}

function NewDialog({ open, dirs, defaultDir, onClose, onCreated }: { open: boolean; dirs: Dirs['dirs']; defaultDir: string; onClose: () => void; onCreated: (name: string, dir: string, openIt: boolean) => void }) {
  const [name, setName] = useState(''); const [dir, setDir] = useState(''); const [cmd, setCmd] = useState(''); const [openIt, setOpenIt] = useState(true); const [busy, setBusy] = useState(false)
  const cwd = dir || defaultDir
  async function go() {
    setBusy(true)
    const { data } = await api<{ ok?: boolean; error?: string }>('/api/terminal/sessions', { method: 'POST', body: JSON.stringify({ name, dir: cwd, command: cmd }) })
    setBusy(false)
    if (data.ok) { onCreated(name, cwd, openIt); onClose(); setName(''); setCmd('') } else toast.error(data.error || 'Could not create')
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>New background terminal</DialogTitle><DialogDescription>A named shell that keeps running on the server with or without your browser. Optionally start a command in it — the shell stays open afterwards so you can check on it later.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <Input autoFocus placeholder="Name, e.g. dev-server" value={name} onChange={(e) => setName(e.target.value.replace(/[^A-Za-z0-9_-]/g, '-'))} aria-label="Name" className="font-mono" />
          <select aria-label="Folder" className="h-8 w-full rounded-lg border bg-background px-2 font-mono text-xs" value={cwd} onChange={(e) => setDir(e.target.value)}>
            {dirs.map((d) => <option key={d.path} value={d.path}>{d.label} — {d.path.replace(/^\/home\/[^/]+/, '~')}</option>)}
          </select>
          <Textarea rows={2} placeholder="Command to run (optional), e.g. npm run dev" value={cmd} onChange={(e) => setCmd(e.target.value)} className="font-mono text-sm" aria-label="Command" />
          <label className="flex items-center gap-2 text-sm"><Switch checked={openIt} onCheckedChange={setOpenIt} />Open it now</label>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!name || busy} onClick={go}>{busy ? <Loader2 className="animate-spin" /> : <Plus />}Create</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default function TerminalPage() {
  const [params, setParams] = useSearchParams()
  const { data, reload } = usePoll<Dirs>('/api/terminal/dirs', 5000)
  const dirs = data?.dirs ?? []; const sessions = data?.sessions ?? []
  const session = params.get('session') || ''
  const sess = sessions.find((s) => s.name === session)
  const dir = params.get('dir') || sess?.path || dirs[0]?.path || ''
  const [nonce, setNonce] = useState(0)
  const [st, setSt] = useState<St>('connecting')
  const [create, setCreate] = useState(false)
  // ?claude=<folder> opens the Claude dialog. Arriving with nothing else, don't also start a shell behind it.
  const claude = params.get('claude')
  const idle = claude !== null && !session && !params.get('dir')
  const setClaude = (d: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (d === null) n.delete('claude'); else { n.set('claude', d); if (dir) n.set('dir', dir) } return n }, { replace: true })
  const known = dirs.some((d) => d.path === dir)
  const open = (s: { name: string; path: string }) => setParams({ session: s.name, dir: s.path })
  async function end(target: { session?: string; dir?: string }) {
    const { data: r } = await api<{ ok: boolean }>('/api/terminal/kill', { method: 'POST', body: JSON.stringify(target) })
    toast[r.ok ? 'success' : 'info'](r.ok ? 'Session ended' : 'No saved session found'); reload()
    if (target.session === session || (!session && target.dir === dir)) setNonce((n) => n + 1)
  }
  return (
    <section className="flex h-[calc(100dvh-9.5rem)] min-h-96 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Terminal</h1>
          <p className="text-xs text-muted-foreground">Real shells on this server. They keep running in the background (tmux) when you leave — reopen any session below. Hold Shift to select text.</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!session && (
            <select aria-label="Folder" className="h-8 max-w-64 rounded-lg border bg-background px-2 font-mono text-xs" value={dir} onChange={(e) => setParams({ dir: e.target.value })}>
              {!known && dir && <option value={dir}>{dir}</option>}
              {dirs.map((d) => <option key={d.path} value={d.path}>{d.label} — {d.path.replace(/^\/home\/[^/]+/, '~')}</option>)}
            </select>
          )}
          <Badge variant="secondary" className={cn('h-6 gap-1.5', st === 'open' ? 'bg-emerald-500/15 text-emerald-500' : st === 'closed' ? 'bg-red-500/15 text-red-500' : 'bg-amber-500/15 text-amber-500')}><PlugZap className="size-3" />{st === 'open' ? 'connected' : st}</Badge>
          <Button size="sm" variant="outline" onClick={() => setNonce((n) => n + 1)}><RefreshCw />Reconnect</Button>
          <Button size="sm" variant="outline" onClick={() => end(session ? { session } : { dir })} title="Kill this shell and anything running in it"><Power />End session</Button>
          <Button size="sm" variant="outline" onClick={() => setClaude(dir)}><Sparkles />Claude</Button>
          <Button size="sm" onClick={() => setCreate(true)}><Plus />New</Button>
        </div>
      </div>
      {sessions.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Background sessions">
          {sessions.map((s) => {
            const active = s.name === session
            return (
              <div key={s.name} className={cn('group flex w-56 shrink-0 items-stretch overflow-hidden rounded-lg border text-left', active ? 'border-primary bg-primary/10' : 'hover:bg-muted/50')}>
                <button role="tab" aria-selected={active} className="min-w-0 flex-1 px-2.5 py-1.5 text-left" onClick={() => open(s)}>
                  <div className="flex items-center gap-1.5 text-xs font-semibold"><span className={cn('size-1.5 rounded-full', s.attached ? 'bg-emerald-500' : 'bg-muted-foreground/50')} title={s.attached ? 'open in a browser' : 'running in background'} /><span className="truncate font-mono">{s.name}</span></div>
                  <div className="truncate font-mono text-[10.5px] text-muted-foreground">{s.preview || s.path.replace(/^\/home\/[^/]+/, '~')}</div>
                </button>
                <button aria-label={`End ${s.name}`} className="px-1.5 text-muted-foreground opacity-0 hover:text-red-500 focus-visible:opacity-100 group-hover:opacity-100 max-sm:opacity-100" onClick={() => end({ session: s.name })}><X className="size-3.5" /></button>
              </div>
            )
          })}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-hidden rounded-xl border bg-[#0b0d10] p-2">
        {dir && !idle ? <Term key={`${session}|${dir}`} dir={dir} session={session} nonce={nonce} onState={setSt} /> : null}
      </div>
      <ClaudeDialog open={claude !== null} initialDir={claude ?? ''} onClose={() => setClaude(null)} />
      <NewDialog open={create} dirs={dirs} defaultDir={dir} onClose={() => setCreate(false)} onCreated={(name, d, openIt) => { reload(); if (openIt) setParams({ session: name, dir: d }); else toast.success(`"${name}" is running in the background`) }} />
    </section>
  )
}
