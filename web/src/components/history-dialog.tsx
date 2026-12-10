import { useEffect, useState } from 'react'
import { Loader2, Undo2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api, type Service } from '@/lib/api'

interface Ver { tag: string; sha: string; ahead?: number }
interface Entry { id: string; ts: number; kind: 'deploy' | 'rollback' | 'backup'; ref?: string; from?: Ver | null; to?: Ver | null; ok: boolean; rolledBack?: boolean; who: string; backup?: string; note?: string }
const label = (v?: Ver | null) => (v ? (v.tag ? v.tag + (v.ahead ? `+${v.ahead}` : '') : v.sha) : '?')
const when = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

interface Props { service: Service | null; onClose: () => void; onRollback: (s: Service, ref: string) => void }

export function HistoryDialog({ service, onClose, onRollback }: Props) {
  const [rows, setRows] = useState<Entry[] | null>(null)
  useEffect(() => {
    setRows(null)
    if (!service) return
    let live = true
    api<{ history: Entry[] }>(`/api/services/${service.name}/history`).then(({ data }) => live && setRows(data.history ?? []))
    return () => { live = false }
  }, [service])

  return (
    <Dialog open={!!service} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-3 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Deploy history · {service?.label}</DialogTitle>
          <DialogDescription>Every deploy, rollback and backup made from Kuro. Roll back returns the server to the version it was on before that deploy.</DialogDescription>
        </DialogHeader>
        {!rows && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Loading…</div>}
        {rows && !rows.length && <div className="py-6 text-center text-sm text-muted-foreground">Nothing yet. New deploys will show up here.</div>}
        <div className="overflow-auto">
          {rows?.map((h) => {
            const target = h.from ? (h.from.tag && !h.from.ahead ? h.from.tag : h.from.sha) : ''
            const canRollback = h.kind !== 'backup' && h.ok && !h.rolledBack && h.from && h.to && h.from.sha !== h.to.sha
            return (
              <div key={h.id} className="flex flex-wrap items-center gap-2 border-b py-2.5 text-sm last:border-0">
                <Badge variant="secondary" className={h.ok ? 'bg-emerald-500/15 text-emerald-500' : 'bg-red-500/15 text-red-500'}>{h.ok ? 'ok' : 'failed'}</Badge>
                <span className="font-medium capitalize">{h.kind}</span>
                {h.kind !== 'backup' && <span className="font-mono text-[13px]">{label(h.from)} → {label(h.to)}</span>}
                {h.rolledBack && <Badge variant="outline" className="border-amber-500/50 text-amber-500">auto-rolled back</Badge>}
                {h.backup && <span className="font-mono text-xs text-muted-foreground" title={h.backup}>backup ✓</span>}
                <span className="ml-auto text-xs tabular-nums text-muted-foreground">{when(h.ts)}</span>
                {service && canRollback && (
                  <Button size="sm" variant="outline" onClick={() => onRollback(service, target)}><Undo2 />Roll back to {label(h.from)}</Button>
                )}
                {h.note && <div className="w-full text-xs text-red-500">{h.note}</div>}
              </div>
            )
          })}
        </div>
      </DialogContent>
    </Dialog>
  )
}
