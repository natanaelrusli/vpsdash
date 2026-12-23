import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { Copy, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageHeader } from '@/components/page-header'
import { useSlashFocus } from '@/hooks/use-slash-focus'
import { usePoll } from '@/hooks/use-poll'
import { cn } from '@/lib/utils'

interface Line { id: string; ts: number; level: number; unit: string; source: string; msg: string }
interface Data { lines: Line[]; limit: number; truncated: boolean }
interface Units { services: { unit: string; label: string }[]; other: string[] }

const LEVEL = ['Emergency', 'Alert', 'Critical', 'Error', 'Warning', 'Notice', 'Info', 'Debug']
const tone = (l: number) => (l <= 3 ? 'text-red-500' : l === 4 ? 'text-amber-500' : 'text-muted-foreground')
const SINCE = [['15m', '15m'], ['1h', '1h'], ['6h', '6h'], ['24h', '24h'], ['7d', '7d']] as const

export default function Logs() {
  const [params, setParams] = useSearchParams()
  const unit = params.get('unit') ?? '', level = params.get('level') ?? '', since = params.get('since') ?? '24h', q = params.get('q') ?? ''
  const [text, setText] = useState(q); const [live, setLive] = useState(true); const [n, setN] = useState(200); const [openId, setOpenId] = useState<string | null>(null)
  const set = (k: string, v: string) => { setN(200); setParams((p) => { const x = new URLSearchParams(p); if (v) x.set(k, v); else x.delete(k); return x }, { replace: true }) }
  // Search the journal once typing pauses.
  useEffect(() => { if (text === q) return; const t = setTimeout(() => set('q', text), 400); return () => clearTimeout(t) }, [text]) // eslint-disable-line react-hooks/exhaustive-deps
  const search = useSlashFocus()
  const { data: units } = usePoll<Units>('/api/logs/units')
  const path = `/api/logs?${new URLSearchParams({ unit, level, since, q, n: String(n) })}`
  const { data, error } = usePoll<Data>(path, live ? 5000 : 0)
  const known = !unit || unit === 'kernel' || units?.services.some((s) => s.unit === unit) || units?.other.includes(unit)
  const label = (u: string) => units?.services.find((s) => s.unit === u)?.label ?? u
  const dayOf = (t: number) => new Date(t).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })

  return (
    <section className="space-y-4">
      <PageHeader title="Logs" actions={<>
        <label className="flex items-center gap-2 text-sm"><Switch checked={live} onCheckedChange={setLive} />Live</label>
        <Button variant="outline" disabled={!data?.lines.length} onClick={async () => { try { await navigator.clipboard.writeText(data!.lines.map((l) => `${new Date(l.ts).toISOString()} ${l.source || l.unit}: ${l.msg}`).join('\n')); toast.success(`Copied ${data!.lines.length} lines`) } catch { toast.error('Copy failed') } }}><Copy />Copy</Button>
      </>}>Everything services and the system write to the journal, newest first.</PageHeader>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input ref={search} className="pl-8" placeholder="Search messages" aria-label="Search messages" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <NativeSelect aria-label="Source" className="w-52 max-sm:flex-1" value={unit} onChange={(e) => set('unit', e.target.value)}>
          <option value="">All sources</option><option value="kernel">Kernel</option>
          {!known && <option value={unit}>{unit}</option>}
          {units && <><optgroup label="Your services">{units.services.map((s) => <option key={s.unit} value={s.unit}>{s.label}</option>)}</optgroup><optgroup label="Other services">{units.other.map((u) => <option key={u} value={u}>{u}</option>)}</optgroup></>}
        </NativeSelect>
        <NativeSelect aria-label="Severity" className="w-44 max-sm:flex-1" value={level} onChange={(e) => set('level', e.target.value)}>
          <option value="">Any severity</option><option value="3">Errors</option><option value="4">Warnings and errors</option><option value="5">Notices and worse</option>
        </NativeSelect>
        <Tabs value={since} onValueChange={(v) => set('since', String(v))}><TabsList aria-label="Time range">{SINCE.map(([v, l]) => <TabsTrigger key={v} value={v}>{l}</TabsTrigger>)}</TabsList></Tabs>
      </div>
      {error && <Card className="px-4 text-sm text-red-500">{error}</Card>}
      {!data ? !error && <Skeleton className="h-96 rounded-xl" /> : (
        <Card className="gap-0 py-0">
          {!data.lines.length && <div className="px-4 py-10 text-center text-sm text-muted-foreground">Nothing logged that matches these filters. Try a longer time range.</div>}
          {data.lines.map((l, i) => {
            const d = new Date(l.ts), dk = dayOf(l.ts), head = i === 0 || dk !== dayOf(data.lines[i - 1].ts)
            const open = openId === l.id
            return (
              <div key={l.id}>
                {head && <div className="border-b bg-muted/50 px-4 py-1.5 text-xs font-medium text-muted-foreground">{dk}</div>}
                <button aria-expanded={open} onClick={() => { if (!getSelection()?.toString()) setOpenId(open ? null : l.id) }} className={cn('grid w-full cursor-pointer grid-cols-[auto_1fr] gap-x-3 border-b px-4 py-1.5 text-left select-text hover:bg-muted/40 md:grid-cols-[4.5rem_10rem_minmax(0,1fr)]', l.level <= 3 && 'bg-red-500/[0.05]')}>
                  <time className="font-mono text-xs leading-5 text-muted-foreground">{d.toLocaleTimeString([], { hour12: false })}</time>
                  <span className="truncate text-xs leading-5 font-medium" title={l.unit}>{unit ? l.source : label(l.unit) || l.source}</span>
                  <span className={cn('font-mono text-xs leading-5 break-words max-md:col-span-2', open ? 'whitespace-pre-wrap' : 'line-clamp-2')}>{l.level <= 4 && <span className={cn('mr-2 font-sans font-semibold', tone(l.level))}>{LEVEL[l.level]}</span>}{l.msg}</span>
                </button>
              </div>
            )
          })}
          <div className="flex items-center justify-between gap-3 px-4 py-2 text-xs text-muted-foreground"><span>{data.truncated ? `Newest ${data.lines.length} lines` : `${data.lines.length} lines`}</span>{data.truncated && n < 1000 && <Button size="sm" variant="ghost" onClick={() => setN((v) => Math.min(1000, v + 400))}>Load more</Button>}</div>
        </Card>
      )}
    </section>
  )
}
