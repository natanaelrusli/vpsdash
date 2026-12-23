import type { ReactNode } from 'react'
import { TimeChart, type Series } from '@/components/viz/time-chart'

export type Range = '1h' | '6h' | '24h' | '7d' | '30d' | '90d'
export type Field = 'cpu' | 'mem' | 'swap' | 'load' | 'disk' | 'read' | 'write'
export interface MetricsData {
  range: Range; step: number; times: number[]; cores: number; since: number
  series: Record<Field, (number | null)[]>; stats: Record<Field, { avg: number; max: number } | null>
  services: Record<string, { label: string; mem: (number | null)[]; cpu: (number | null)[] }>
  disks: { mount: string; size: number; used: number; avail: number; fs: string }[]
  forecast: { perDay: number; days: number | null } | null
}
/** x-axis labels: clock time up to a day, dates beyond. */
export const timeFmt = (range: string) => (t: number) => (/^\d+h$/.test(range) ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }))

export function Legend({ series }: { series: Pick<Series, 'key' | 'label' | 'color'>[] }) {
  return <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">{series.map((s) => <span key={s.key} className="flex items-center gap-1.5"><span className="h-0.5 w-3.5 rounded" style={{ background: s.color }} />{s.label}</span>)}</div>
}

export function ChartBlock({ title, summary, series, children, ...chart }: { title: string; summary?: ReactNode; children?: ReactNode } & Omit<React.ComponentProps<typeof TimeChart>, 'ariaLabel' | 'title'>) {
  return (
    <div className="min-w-0">
      <div className="mb-2 flex min-h-8 flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {series.length > 1 && <Legend series={series} />}
        {summary && <div className="ml-auto text-xs text-muted-foreground tabular-nums">{summary}</div>}
      </div>
      <TimeChart ariaLabel={title} series={series} {...chart} />
      {children}
    </div>
  )
}
