import { useEffect, useId, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

export interface Series { key: string; label: string; color: string; values: (number | null)[] }
interface Props {
  times: number[]; series: Series[]; height?: number; fmt: (v: number) => string
  /** y-axis tick generator override; default is 4 "nice" ticks from 0 */
  yMax?: number; timeFmt?: (t: number) => string; className?: string; ariaLabel: string
  /** Labelled horizontal line, e.g. an alert threshold or the number of cores. Drawn only when it fits the axis. */
  refLine?: { value: number; label: string }
}

const nice = (max: number) => {
  if (max <= 0) return 1
  const p = Math.pow(10, Math.floor(Math.log10(max))); const n = max / p
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 4 ? 4 : n <= 8 ? 8 : 10) * p
}

/** Thin multi-series line/area chart with recessive gridlines and a crosshair tooltip. One y-axis, starts at zero. */
export function TimeChart({ times, series, height = 180, fmt, yMax, timeFmt, className, ariaLabel, refLine }: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(600)
  const [hover, setHover] = useState<number | null>(null)
  const uid = useId().replace(/:/g, '')
  useEffect(() => {
    const el = wrap.current; if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth || 600)); ro.observe(el); setW(el.clientWidth || 600)
    return () => ro.disconnect()
  }, [])
  const n = times.length
  const all = series.flatMap((s) => s.values.filter((v): v is number => v != null))
  const top = yMax ?? nice(Math.max(...all, 0) * 1.08)
  const L = 52, R = 8, T = 8, B = 20
  const iw = Math.max(10, w - L - R), ih = height - T - B
  const X = (i: number) => L + (n <= 1 ? 0 : (i / (n - 1)) * iw)
  const Y = (v: number) => T + ih - (Math.min(v, top) / top) * ih
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * top)
  const tf = timeFmt ?? ((t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
  const xl = n > 1 ? (iw < 360 ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1]).map((f) => Math.round(f * (n - 1))) : []
  const paths = series.map((s) => {
    // One run per unbroken stretch of data, so gaps stay empty in both the line and the fill.
    const runs: number[][] = []; let open = false
    s.values.forEach((v, i) => { if (v == null) { open = false; return } if (open) runs[runs.length - 1].push(i); else runs.push([i]); open = true })
    const path = (r: number[]) => r.map((i, k) => `${k ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(s.values[i]!).toFixed(1)}`).join(' ')
    return {
      line: runs.map(path).join(' '),
      area: runs.filter((r) => r.length > 1).map((r) => `${path(r)} L${X(r[r.length - 1]).toFixed(1)} ${Y(0)} L${X(r[0]).toFixed(1)} ${Y(0)} Z`).join(' '),
      dots: runs.filter((r) => r.length === 1).map((r) => r[0]),
    }
  })
  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const i = Math.round(((e.clientX - r.left - L) / iw) * (n - 1))
    setHover(i >= 0 && i < n ? i : null)
  }
  return (
    <div ref={wrap} className={cn('relative select-none', className)} style={{ height }} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <svg width={w} height={height} role="img" aria-label={ariaLabel} className="block">
        <defs>{series.map((s) => <linearGradient key={s.key} id={`${uid}${s.key}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={s.color} stopOpacity="0.14" /><stop offset="100%" stopColor={s.color} stopOpacity="0" /></linearGradient>)}</defs>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={L} x2={w - R} y1={Y(t)} y2={Y(t)} stroke="currentColor" strokeOpacity={i === 0 ? 0.25 : 0.1} strokeWidth="1" />
            <text x={L - 6} y={Y(t) + 3.5} textAnchor="end" className="fill-muted-foreground" fontSize="10.5">{fmt(t)}</text>
          </g>
        ))}
        {refLine && refLine.value > 0 && refLine.value <= top && (<g>
          <line x1={L} x2={w - R} y1={Y(refLine.value)} y2={Y(refLine.value)} stroke="currentColor" strokeOpacity="0.45" />
          <text x={w - R} y={Y(refLine.value) + (Y(refLine.value) < T + 14 ? 12 : -4)} textAnchor="end" className="fill-muted-foreground" fontSize="10.5">{refLine.label}</text>
        </g>)}
        {xl.map((i, k) => <text key={i} x={X(i)} y={height - 5} textAnchor={k === 0 ? 'start' : k === xl.length - 1 ? 'end' : 'middle'} className="fill-muted-foreground" fontSize="10.5">{tf(times[i])}</text>)}
        {series.map((s, k) => paths[k].line && (
          <g key={s.key}>
            {paths[k].area && <path d={paths[k].area} fill={`url(#${uid}${s.key})`} />}
            {paths[k].dots.map((i) => <circle key={i} cx={X(i)} cy={Y(s.values[i]!)} r="2" fill={s.color} />)}
            <path d={paths[k].line} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          </g>
        ))}
        {hover != null && (<>
          <line x1={X(hover)} x2={X(hover)} y1={T} y2={T + ih} stroke="currentColor" strokeOpacity="0.3" />
          {series.map((s) => { const v = s.values[hover]; return v == null ? null : <circle key={s.key} cx={X(hover)} cy={Y(v)} r="4" fill={s.color} stroke="var(--card)" strokeWidth="2" /> })}
        </>)}
      </svg>
      {hover != null && (
        <div className="pointer-events-none absolute z-10 min-w-36 rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md" style={{ top: 4, left: X(hover) > w * 0.6 ? undefined : X(hover) + 12, right: X(hover) > w * 0.6 ? w - X(hover) + 12 : undefined }}>
          <div className="mb-1 text-[11px] text-muted-foreground">{new Date(times[hover]).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
          {series.map((s) => (
            <div key={s.key} className="flex items-center justify-between gap-4"><span className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-3 rounded" style={{ background: s.color }} />{s.label}</span><b className="tabular-nums">{s.values[hover] == null ? '—' : fmt(s.values[hover]!)}</b></div>
          ))}
        </div>
      )}
    </div>
  )
}
