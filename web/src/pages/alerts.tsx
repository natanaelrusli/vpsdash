import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ActiveAlertRow, AlertFeed, useAlerts, type AlertData, type Thresholds } from '@/components/alerts-card'
import { NotificationsCard } from '@/components/notifications-card'
import { PageHeader } from '@/components/page-header'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

const LEVELS = [
  { key: 'cpu', label: 'CPU', hint: 'average load on all cores' }, { key: 'mem', label: 'Memory', hint: 'RAM in use' },
  { key: 'swap', label: 'Swap', hint: 'swap space in use' }, { key: 'disk', label: 'Disk', hint: 'every mounted disk' },
] as const
type Form = Record<keyof Thresholds, string>
const toForm = (t: Thresholds) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, String(v)])) as Form

function Rules({ data, reload }: { data: AlertData; reload: () => void }) {
  const saved = JSON.stringify(data.thresholds)
  const [f, setF] = useState<Form>(() => toForm(data.thresholds)); const [busy, setBusy] = useState(false)
  useEffect(() => setF(toForm(JSON.parse(saved))), [saved])
  const set = (k: keyof Thresholds, v: string) => setF((p) => ({ ...p, [k]: v.replace(/\D/g, '').slice(0, 3) }))
  const dirty = JSON.stringify(toForm(data.thresholds)) !== JSON.stringify(f)
  async function save() {
    if (Object.values(f).some((v) => v === '')) return toast.error('Fill in every threshold, or switch it off')
    setBusy(true)
    try {
      const { data: r } = await api<{ ok?: boolean; error?: string }>('/api/alerts/thresholds', { method: 'POST', body: JSON.stringify(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, Number(v)]))) })
      if (r.ok) { toast.success('Alert rules saved'); reload() } else toast.error(r.error || 'Could not save')
    } catch (e) { toast.error((e as Error).message) }
    setBusy(false)
  }
  const num = (k: keyof Thresholds, label: string) => <Input inputMode="numeric" aria-label={label} className="h-7 w-14 text-right tabular-nums" value={f[k]} onChange={(e) => set(k, e.target.value)} />
  return (
    <section>
      <h2 className="mb-3 text-[15px] font-semibold">Alert rules</h2>
      <Card className="gap-0 py-0">
        {LEVELS.map(({ key, label, hint }) => {
          const on = f[key] !== '0'
          return (
            <div key={key} className="flex min-h-13 flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2.5 text-sm">
              <Switch checked={on} aria-label={`${label} alert`} onCheckedChange={(v) => setF((p) => ({ ...p, [key]: v ? String(data.thresholds[key] || data.defaults[key]) : '0' }))} />
              <div className={cn('min-w-24 flex-1', !on && 'text-muted-foreground')}><span className="font-medium">{label}</span> <span className="text-xs text-muted-foreground max-sm:hidden">{hint}</span></div>
              {on ? <div className="flex items-center gap-1.5 text-muted-foreground">above {num(key, `${label} threshold in percent`)}%{key === 'cpu' && <> for {num('cpuMinutes', 'Minutes CPU must stay high')} min</>}</div> : <span className="text-xs text-muted-foreground">off</span>}
            </div>
          )
        })}
        <div className="flex min-h-13 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
          <div className="min-w-24 flex-1"><span className="font-medium">Service down</span> <span className="text-xs text-muted-foreground max-sm:hidden">checked every 30 s</span></div>
          <div className="flex items-center gap-1.5 text-muted-foreground">after {num('downChecks', 'Failed checks before a service alert')} failed checks</div>
        </div>
        {dirty && <div className="flex justify-end gap-2 border-t bg-muted/40 px-4 py-2.5"><Button size="sm" variant="ghost" onClick={() => setF(toForm(data.thresholds))}>Discard</Button><Button size="sm" disabled={busy} onClick={save}>Save rules</Button></div>}
      </Card>
      <p className="mt-2 text-xs text-muted-foreground">An alert clears once usage falls 5 points below its limit. Domains, certificates and backups are always checked.</p>
    </section>
  )
}

export default function Alerts() {
  const { data: a, reload } = useAlerts()
  const [tab, setTab] = useState('all')
  if (!a) return <div className="space-y-5"><Skeleton className="h-12 w-72" /><Skeleton className="h-64 rounded-xl" /></div>
  const until = (key: string) => a.mutes.find((m) => m.key === key)?.until
  // A mute can outlive its alert; keep it listed so it can be undone.
  const idle = a.mutes.filter((m) => !a.active.some((x) => x.key === m.key)).map((m) => ({ key: m.key, title: m.key.replace(/^(svc|pub|cert|backup):/, ''), detail: 'no problem right now', since: null, muted: true }))
  return (
    <div className="space-y-7">
      <PageHeader title="Alerts">What is wrong now, when Kuro should speak up, and where it sends the message.</PageHeader>
      <section>
        <h2 className="mb-3 text-[15px] font-semibold">Active now</h2>
        <Card className="gap-0 py-0">
          {[...a.active, ...idle].map((x) => <ActiveAlertRow key={x.key} a={x} until={until(x.key)} onChanged={reload} />)}
          {!a.active.length && !idle.length && <div className="flex items-center gap-2 px-4 py-4 text-sm text-muted-foreground"><CheckCircle2 className="size-4 text-emerald-500" />Nothing is wrong.</div>}
        </Card>
      </section>
      <div className="grid items-start gap-x-5 gap-y-7 lg:grid-cols-2">
        <Rules data={a} reload={reload} />
        <NotificationsCard config={a.config} reload={reload} />
      </div>
      <section>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 className="text-[15px] font-semibold">History</h2>
          <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="ml-auto"><TabsList><TabsTrigger value="all">All</TabsTrigger><TabsTrigger value="alert">Problems</TabsTrigger><TabsTrigger value="ok">Recoveries</TabsTrigger></TabsList></Tabs>
        </div>
        <Card className="gap-0 py-0"><AlertFeed key={tab} events={tab === 'all' ? a.events : a.events.filter((e) => e.level === tab)} limit={20} /></Card>
      </section>
    </div>
  )
}
