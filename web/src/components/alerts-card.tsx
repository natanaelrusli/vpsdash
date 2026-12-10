import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { BellRing, CheckCircle2, TriangleAlert } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { api } from '@/lib/api'
import { NotificationsCard, type NotifyConfig } from '@/components/notifications-card'

interface Ev { id: string; ts: number; level: 'alert' | 'ok' | 'info'; title: string; detail?: string }
interface Alerts { events: Ev[]; active: string[]; channels: { telegram: boolean; webhook: boolean }; config?: NotifyConfig }

export function AlertsCard({ limit, action }: { limit?: number; action?: ReactNode } = {}) {
  const [a, setA] = useState<Alerts | null>(null)
  const load = useCallback(() => api<Alerts>('/api/alerts').then(({ data }) => setA(data)).catch(() => {}), [])
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t) }, [load])
  if (!a) return null
  const pushOn = a.channels.telegram || a.channels.webhook
  return (
    <>
    {!limit && <div className="mb-8"><NotificationsCard config={a.config} reload={load} /></div>}
    <section className={limit ? 'mt-8' : undefined}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-[15px] font-semibold">Alerts <span className="text-[13px] font-medium text-muted-foreground">{a.active.length ? `${a.active.length} active` : 'none active'}</span></h2>
        {action}<span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground"><BellRing className="size-3.5" />{pushOn ? `Notifying via ${[a.channels.telegram && 'Telegram', a.channels.webhook && 'webhook'].filter(Boolean).join(' + ')}` : 'In-app only — connect Telegram or a webhook above to get pushed'}</span>
      </div>
      <Card className="gap-0 py-1">
        {!a.events.length && <div className="px-5 py-4 text-sm text-muted-foreground">No alerts so far. Kuro checks services, disk, memory and swap every 30 seconds.</div>}
        {a.events.slice(0, limit ?? 100).map((e) => (
          <div key={e.id} className="flex items-start gap-3 border-b px-5 py-2.5 text-sm last:border-0">
            {e.level === 'ok' ? <CheckCircle2 className="mt-0.5 size-4 text-emerald-500" /> : <TriangleAlert className="mt-0.5 size-4 text-red-500" />}
            <div className="min-w-0 flex-1"><div className="font-medium">{e.title}</div>{e.detail && <div className="truncate font-mono text-xs text-muted-foreground">{e.detail}</div>}</div>
            <div className="text-xs tabular-nums text-muted-foreground">{new Date(e.ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
          </div>
        ))}
      </Card>
    </section>
    </>
  )
}
