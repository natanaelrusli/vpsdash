import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { api, type Service } from '@/lib/api'
import { cn } from '@/lib/utils'

interface Props { service: Service | null; output: { title: string; text: string } | null; onClose: () => void }
interface Line { ts: string; body: string; cls: '' | 'err' | 'warn' | 'sys' }

function parse(raw: string, plain: boolean): Line[] {
  return raw.split('\n').filter(Boolean).map((l) => {
    if (plain) return { ts: '', body: l, cls: '' as const }
    const m = l.match(/^(\S+)\s+\S+\s+(.*)$/)
    const body = m ? m[2] : l
    const cls = /\b(error|fatal|fail(ed|ure)?|exception|panic|denied|ECONN)\b/i.test(body) ? 'err' : /\bwarn(ing)?\b/i.test(body) ? 'warn' : /systemd\[1\]/.test(body) ? 'sys' : ''
    return { ts: m ? m[1].replace('T', ' ').slice(0, 19) : '', body, cls }
  })
}

export function LogsDialog({ service, output, onClose }: Props) {
  const open = !!service || !!output
  const [raw, setRaw] = useState('')
  const [filter, setFilter] = useState('')
  const [follow, setFollow] = useState(true)
  const [errOnly, setErrOnly] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  const load = useCallback(async () => {
    if (!service) return
    const { data } = await api<{ output?: string }>(`/api/services/${service.name}/logs?n=300`)
    setRaw(data.output ?? '')
  }, [service])

  useEffect(() => {
    if (output) { setRaw(output.text); return }
    if (!service) { setRaw(''); return }
    stick.current = true; setRaw(''); load()
    const t = setInterval(() => follow && load(), 3000)
    return () => clearInterval(t)
  }, [service, output, follow, load])

  const lines = useMemo(() => parse(raw, !!output).filter((x) =>
    (!filter || x.body.toLowerCase().includes(filter.toLowerCase())) && (!errOnly || x.cls === 'err' || x.cls === 'warn')), [raw, output, filter, errOnly])

  useEffect(() => { const b = box.current; if (b && stick.current) b.scrollTop = b.scrollHeight }, [lines])

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-3 sm:max-w-4xl">
        <DialogHeader><DialogTitle>{output ? output.title : `Logs · ${service?.label ?? ''}`}</DialogTitle></DialogHeader>
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <Input className="w-56" placeholder="Filter lines…" aria-label="Filter log lines" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {!output && <div className="flex items-center gap-2"><Switch id="follow" checked={follow} onCheckedChange={setFollow} /><Label htmlFor="follow">Auto-refresh</Label></div>}
          <div className="flex items-center gap-2"><Switch id="erronly" checked={errOnly} onCheckedChange={setErrOnly} /><Label htmlFor="erronly">Errors &amp; warnings</Label></div>
          <span className="ml-auto tabular-nums">{lines.length} lines</span>
          <Button variant="outline" size="sm" onClick={async () => { try { await navigator.clipboard.writeText(lines.map((l) => `${l.ts} ${l.body}`).join('\n')); toast.success('Copied to clipboard') } catch { toast.error('Copy failed') } }}><Copy />Copy</Button>
        </div>
        <div
          ref={box}
          onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40 }}
          className="h-[min(58vh,540px)] overflow-auto rounded-lg bg-muted/50 p-3 font-mono text-xs leading-relaxed"
        >
          {lines.map((x, i) => (
            <div key={i} className={cn('whitespace-pre-wrap break-words text-muted-foreground', x.cls === 'err' && 'text-red-500', x.cls === 'warn' && 'text-amber-500', x.cls === 'sys' && 'text-primary')}>
              {x.ts && <span className="text-muted-foreground/60">{x.ts}  </span>}{x.body}
            </div>
          ))}
          {!lines.length && <div className="text-muted-foreground/70">{raw ? 'No lines match.' : 'Loading…'}</div>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
