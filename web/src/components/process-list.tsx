import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { SystemInfo } from '@/lib/api'
import { fmtB } from '@/lib/format'

export function ProcessList({ top }: { top: SystemInfo['top'] }) {
  const max = Math.max(1, ...top.map((p) => p.rss))
  return (
    <Card>
      <CardHeader><CardTitle className="text-sm text-muted-foreground">Top processes by memory</CardTitle></CardHeader>
      <CardContent className="space-y-1.5">
        {top.map((p) => (
          <div key={p.pid} className="grid grid-cols-[1fr_auto] items-center gap-3 text-[13px] sm:grid-cols-[minmax(150px,230px)_1fr_74px]">
            <div className="truncate">{p.name}<span className="ml-1.5 text-xs text-muted-foreground/70">pid {p.pid}</span></div>
            <div className="hidden h-1.5 overflow-hidden rounded-full bg-muted sm:block"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(p.rss / max) * 100}%` }} /></div>
            <div className="whitespace-nowrap text-right tabular-nums text-muted-foreground">{fmtB(p.rss)}</div>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
