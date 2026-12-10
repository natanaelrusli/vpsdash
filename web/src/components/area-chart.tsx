import { useId, useState } from 'react'

interface Props { values: number[]; max?: number; color: string; format: (v: number) => string }

export function AreaChart({ values, max, color, format }: Props) {
  const id = useId()
  const [hover, setHover] = useState<number | null>(null)
  const W = 300, H = 64, n = Math.max(values.length, 2)
  const m = max ?? Math.max(1, ...values) * 1.15
  const X = (i: number) => (i / (n - 1)) * W
  const Y = (v: number) => H - 4 - (Math.min(v, m) / m) * (H - 10)
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ')

  return (
    <div
      className="relative -mx-4 mt-3 h-16 cursor-crosshair"
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        const i = Math.round(((e.clientX - r.left) / r.width) * (n - 1))
        setHover(i >= 0 && i < values.length ? i : null)
      }}
      onMouseLeave={() => setHover(null)}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-full w-full">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.32" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {values.length > 0 && <path d={`${line} L${W} ${H} L0 ${H} Z`} fill={`url(#${id})`} />}
        <path d={line} fill="none" stroke={color} strokeWidth="1.8" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        {hover != null && <circle cx={X(hover)} cy={Y(values[hover])} r="3.5" fill={color} stroke="var(--card)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
      </svg>
      {hover != null && (
        <div
          className="pointer-events-none absolute top-0 -translate-x-1/2 whitespace-nowrap rounded-md border bg-popover px-2 py-0.5 text-[11px] text-popover-foreground shadow"
          style={{ left: `${Math.min(Math.max((X(hover) / W) * 100, 12), 88)}%` }}
        >
          {format(values[hover])} · {Math.round(((values.length - 1 - hover) * 5) / 6) / 10}m ago
        </div>
      )}
    </div>
  )
}
