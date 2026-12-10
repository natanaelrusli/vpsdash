import type { ReactNode } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { AreaChart } from '@/components/area-chart'
import { toneColor } from '@/lib/format'

function Ring({ pct, color }: { pct: number; color: string }) {
  const R = 32, C = 2 * Math.PI * R, p = Math.max(0, Math.min(100, pct))
  return (
    <div className="relative size-[76px] shrink-0">
      <svg width="76" height="76" viewBox="0 0 76 76">
        <circle cx="38" cy="38" r={R} fill="none" className="stroke-muted" strokeWidth="7" />
        <circle cx="38" cy="38" r={R} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round"
          strokeDasharray={`${(C * p) / 100} ${C}`} transform="rotate(-90 38 38)" style={{ transition: 'stroke-dasharray .6s' }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-[17px] font-semibold tabular-nums">{Math.round(p)}%</div>
    </div>
  )
}

interface Props {
  label: string; pct: number; big: ReactNode; detail: string
  series?: number[]; max?: number; format?: (v: number) => string; usageBar?: boolean
}

export function GaugeCard({ label, pct, big, detail, series = [], max, format = (v) => v.toFixed(0), usageBar }: Props) {
  const color = toneColor(pct)
  return (
    <Card className="overflow-hidden">
      <CardContent className="flex h-full flex-col">
        <div className="flex items-center gap-4">
          <Ring pct={pct} color={color} />
          <div className="min-w-0">
            <div className="text-xs font-medium text-muted-foreground">{label}</div>
            <div className="mt-0.5 text-sm tabular-nums [&_b]:text-lg [&_b]:font-semibold [&_b]:tracking-[-0.01em]">{big}</div>
            <div className="text-xs text-muted-foreground/80">{detail}</div>
          </div>
        </div>
        {usageBar ? (
          <div className="mb-1 mt-4">
            <div className="h-2.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: color }} /></div>
            <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground/80"><span>Used</span><span>Free</span></div>
          </div>
        ) : <AreaChart values={series} max={max} color={color} format={format} />}
      </CardContent>
    </Card>
  )
}
