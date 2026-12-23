import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Search, X } from 'lucide-react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { PageHeader } from '@/components/page-header'
import { useSlashFocus } from '@/hooks/use-slash-focus'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { fmtB, fmtT } from '@/lib/format'
import { cn } from '@/lib/utils'

interface Proc { pid: number; start: string; user: string; state: string; elapsed: number; rss: number; threads: number; name: string; cmd: string; unit: string | null; cpu: number; own: boolean }
interface Data { processes: Proc[]; total: number; cores: number }
type Key = 'cpu' | 'rss' | 'elapsed' | 'name'
const STATE: Record<string, string> = { D: 'waiting on disk', Z: 'zombie', T: 'stopped' }

export default function Processes() {
  const { data, error, reload } = usePoll<Data>('/api/processes', 4000)
  const [q, setQ] = useState(''); const [sort, setSort] = useState<Key>('cpu'); const [all, setAll] = useState(false)
  const [end, setEnd] = useState<Proc | null>(null); const [force, setForce] = useState(false)
  const search = useSlashFocus()
  useEffect(() => setForce(false), [end])
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (data?.processes ?? []).filter((p) => !t || `${p.pid} ${p.name} ${p.cmd} ${p.user} ${p.unit ?? ''}`.toLowerCase().includes(t))
      .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : b[sort] - a[sort]) || b.rss - a.rss)
  }, [data, q, sort])
  const shown = all || q ? list : list.slice(0, 25)
  const maxRss = Math.max(1, ...(data?.processes ?? []).map((p) => p.rss))

  async function stop() {
    if (!end) return
    const p = end, sig = force ? 'KILL' : 'TERM'; setEnd(null)
    try {
      const { data: r } = await api<{ ok?: boolean; error?: string }>(`/api/processes/${p.pid}/signal`, { method: 'POST', body: JSON.stringify({ signal: sig, start: p.start }) })
      if (r.ok) toast.success(force ? `Killed ${p.name}` : `Asked ${p.name} to exit`); else toast.error(r.error || 'Could not end the process')
    } catch (e) { toast.error((e as Error).message) }
    setTimeout(reload, 800)
  }
  const th = (k: Key, label: string, cls = '') => <th className={cn('px-3 py-2 font-medium', cls)} aria-sort={sort === k ? (k === 'name' ? 'ascending' : 'descending') : undefined}><button className={cn('hover:text-foreground', sort === k && 'text-foreground')} onClick={() => setSort(k)}>{label}{sort === k && (k === 'name' ? ' ↑' : ' ↓')}</button></th>

  return (
    <section className="space-y-5">
      <PageHeader title="Processes" actions={
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input ref={search} className="pl-8" placeholder="Name, command, user or pid" aria-label="Search processes" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      }>{data ? `${data.total} running. ` : ''}CPU is measured live; 100% is one of {data?.cores ?? 'the'} cores.</PageHeader>
      {!data ? (error ? <Card className="px-4 text-sm text-red-500">Could not load processes: {error}</Card> : <Skeleton className="h-96 rounded-xl" />) : (
        <Card className="gap-0 py-0">
          <table className="w-full table-fixed text-sm">
            <thead className="border-b text-xs text-muted-foreground">
              <tr>{th('name', 'Process', 'pl-4 text-left')}<th className="w-40 px-3 py-2 text-left font-medium max-lg:hidden">Service</th><th className="w-28 px-3 py-2 text-left font-medium max-md:hidden">User</th>{th('cpu', 'CPU', 'w-18 text-right')}{th('rss', 'Memory', 'w-24 text-right sm:w-40')}{th('elapsed', 'Running', 'w-24 text-right max-sm:hidden')}<th className="w-11"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody className="tabular-nums">
              {shown.map((p) => (
                <tr key={`${p.pid}-${p.start}`} className="group border-b last:border-0 hover:bg-muted/40">
                  <td className="overflow-hidden py-1.5 pl-4 pr-3">
                    <div className="truncate"><span className="font-medium">{p.name}</span> <span className="text-xs text-muted-foreground">{p.pid}{STATE[p.state] && <span className="text-amber-500"> {STATE[p.state]}</span>}</span></div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground" title={p.cmd}>{p.cmd}</div>
                  </td>
                  <td className="truncate px-3 text-[13px] text-muted-foreground max-lg:hidden">{p.unit && !/^user@/.test(p.unit) ? p.unit : ''}</td>
                  <td className="truncate px-3 text-[13px] text-muted-foreground max-md:hidden">{p.user}</td>
                  <td className={cn('px-3 text-right', p.cpu >= 80 ? 'font-semibold text-red-500' : p.cpu >= 0.1 ? '' : 'text-muted-foreground')}>{p.cpu.toFixed(1)}%</td>
                  <td className="px-3 text-right"><div className="flex items-center justify-end gap-2.5"><span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted max-sm:hidden"><span className="block h-full rounded-full bg-(--viz-1)" style={{ width: `${(100 * p.rss) / maxRss}%` }} /></span><span className="w-14 whitespace-nowrap">{fmtB(p.rss)}</span></div></td>
                  <td className="px-3 text-right text-muted-foreground max-sm:hidden">{fmtT(p.elapsed)}</td>
                  <td className="pr-2 text-right">{p.own && <Button size="icon-sm" variant="ghost" aria-label={`End ${p.name} (${p.pid})`} title="End process" className="text-muted-foreground hover:text-red-500" onClick={() => setEnd(p)}><X /></Button>}</td>
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">No process matches “{q}”.</td></tr>}
            </tbody>
          </table>
          {!q && list.length > 25 && <div className="border-t p-2 text-center"><Button size="sm" variant="ghost" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${list.length}`}</Button></div>}
        </Card>
      )}
      <p className="text-xs text-muted-foreground">You can end processes that run as the same user as Kuro. To stop a service, use the Services page, otherwise systemd may start it again.</p>
      <AlertDialog open={!!end} onOpenChange={(o) => !o && setEnd(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>End {end?.name}?</AlertDialogTitle><AlertDialogDescription>Process {end?.pid} is asked to exit. Unsaved work in it may be lost.</AlertDialogDescription></AlertDialogHeader>
          <div className="max-h-24 overflow-auto rounded-lg bg-muted/60 px-2.5 py-2 font-mono text-xs break-all">{end?.cmd}</div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={force} onChange={(e) => setForce(e.target.checked)} /><span>Kill immediately <span className="text-muted-foreground">(only if it ignores a normal request)</span></span></label>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={stop}>{force ? 'Kill process' : 'End process'}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
