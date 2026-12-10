import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { toast } from 'sonner'
import { PlugZap, Power, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

type St = 'connecting' | 'open' | 'closed'

function Term({ dir, nonce, onState }: { dir: string; nonce: number; onState: (s: St) => void }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = host.current; if (!el) return
    const term = new Terminal({ cursorBlink: true, fontSize: 13, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', scrollback: 5000, theme: { background: '#0b0d10', foreground: '#e6e8eb' } })
    const fit = new FitAddon(); term.loadAddon(fit); term.open(el); fit.fit()
    onState('connecting')
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/terminal?dir=${encodeURIComponent(dir)}`)
    ws.binaryType = 'arraybuffer'
    const sendSize = () => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'r', c: term.cols, r: term.rows })) }
    ws.onopen = () => { onState('open'); sendSize(); term.focus() }
    ws.onmessage = (e) => term.write(e.data instanceof ArrayBuffer ? new Uint8Array(e.data) : String(e.data))
    ws.onclose = () => { onState('closed'); term.write('\r\n\x1b[2m[disconnected]\x1b[0m\r\n') }
    const sub = term.onData((d) => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'i', d })) })
    const ro = new ResizeObserver(() => { try { fit.fit(); sendSize() } catch { /* hidden */ } })
    ro.observe(el)
    return () => { ro.disconnect(); sub.dispose(); ws.onclose = null; ws.close(); term.dispose() }
  }, [dir, nonce, onState])
  return <div ref={host} className="h-full w-full" />
}

export default function TerminalPage() {
  const [params, setParams] = useSearchParams()
  const { data, reload } = usePoll<{ dirs: { label: string; path: string }[]; sessions: { name: string; path: string; attached: number }[] }>('/api/terminal/dirs')
  const dir = params.get('dir') || data?.dirs[0]?.path || ''
  const [nonce, setNonce] = useState(0)
  const [st, setSt] = useState<St>('connecting')
  const dirs = data?.dirs ?? []
  const known = dirs.some((d) => d.path === dir)
  async function endSession() {
    const { data: r } = await api<{ ok: boolean }>('/api/terminal/kill', { method: 'POST', body: JSON.stringify({ dir }) })
    toast[r.ok ? 'success' : 'info'](r.ok ? 'Session ended' : 'No saved session for this folder'); setNonce((n) => n + 1); reload()
  }
  return (
    <section className="flex h-[calc(100dvh-9.5rem)] min-h-96 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Terminal</h1>
          <p className="text-xs text-muted-foreground">A real shell on this server. Sessions persist (tmux), so you can reconnect and pick up where you left off. Hold Shift to select text.</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select aria-label="Folder" className="h-8 max-w-64 rounded-lg border bg-background px-2 font-mono text-xs" value={dir} onChange={(e) => setParams({ dir: e.target.value })}>
            {!known && dir && <option value={dir}>{dir}</option>}
            {dirs.map((d) => <option key={d.path} value={d.path}>{d.label} — {d.path.replace(/^\/home\/[^/]+/, '~')}</option>)}
          </select>
          <Badge variant="secondary" className={cn('h-6 gap-1.5', st === 'open' ? 'bg-emerald-500/15 text-emerald-500' : st === 'closed' ? 'bg-red-500/15 text-red-500' : 'bg-amber-500/15 text-amber-500')}><PlugZap className="size-3" />{st === 'open' ? 'connected' : st}</Badge>
          <Button size="sm" variant="outline" onClick={() => setNonce((n) => n + 1)}><RefreshCw />Reconnect</Button>
          <Button size="sm" variant="outline" onClick={endSession} title="Close this folder's saved shell session"><Power />End session</Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden rounded-xl border bg-[#0b0d10] p-2">
        {dir ? <Term key={dir} dir={dir} nonce={nonce} onState={setSt} /> : null}
      </div>
    </section>
  )
}
