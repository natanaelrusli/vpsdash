import { useId, useState } from 'react'

export interface SparkSeries { label?: string; values: number[]; color: string }
interface Props { series: SparkSeries[]; max?: number; format: (v: number) => string; label: string }

/** Small axis-less chart of the live window (one sample every 5 s, newest on the right). */
export function AreaChart({ series, max, format, label }: Props) {
  const id = useId()
  const [hover, setHover] = useState<number | null>(null)
  const len = Math.max(...series.map((s) => s.values.length)), n = Math.max(len, 2)
  const W = 300, H = 56
  const m = max ?? (Math.max(0, ...series.flatMap((s) => s.values)) * 1.15 || 1)
  const X = (i: number) => (i / (n - 1)) * W
  const Y = (v: number) => H - 1 - (Math.min(v, m) / m) * (H - 8)
  const line = (v: number[]) => v.map((y, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(y).toFixed(1)}`).join(' ')
  const ago = hover == null ? 0 : (len - 1 - hover) * 5
  return (
    <div className="relative h-14 cursor-crosshair"
      onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.round(((e.clientX - r.left) / r.width) * (n - 1)); setHover(i >= 0 && i < len ? i : null) }}
      onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-full w-full rounded-b-xl" role="img" aria-label={label}>
        <defs>{series.map((s, k) => <linearGradient key={k} id={id + k} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={s.color} stopOpacity="0.2" /><stop offset="100%" stopColor={s.color} stopOpacity="0" /></linearGradient>)}</defs>
        {series.map((s, k) => s.values.length > 1 && (
          <g key={k}>
            <path d={`${line(s.values)} L${X(s.values.length - 1)} ${H} L0 ${H} Z`} fill={`url(#${id + k})`} />
            <path d={line(s.values)} fill="none" stroke={s.color} strokeWidth="1.75" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </g>
        ))}
        {hover != null && <line x1={X(hover)} x2={X(hover)} y1="0" y2={H} stroke="currentColor" strokeOpacity="0.35" vectorEffect="non-scaling-stroke" />}
      </svg>
      {hover != null && (
        <div className="pointer-events-none absolute bottom-full z-10 -translate-x-1/2 whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-[11px] tabular-nums text-popover-foreground shadow-md" style={{ left: `${Math.min(Math.max((X(hover) / W) * 100, 22), 78)}%` }}>
          {series.map((s, k) => <span key={k} className="mr-2">{s.label && `${s.label} `}<b className="font-semibold">{s.values[hover] == null ? '—' : format(s.values[hover])}</b></span>)}
          <span className="text-muted-foreground">{ago < 60 ? `${ago}s` : `${Math.round(ago / 6) / 10}m`} ago</span>
        </div>
      )}
    </div>
  )
}
