import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'

/** Headline number with one line of context and an optional plot flush with the bottom edge. */
export function MetricTile({ label, value, tone, detail, to, children }: { label: string; value: ReactNode; tone?: string; detail: ReactNode; to: string; children?: ReactNode }) {
  return (
    <Card className="gap-0 overflow-visible py-0">
      <div className="px-4 pt-3.5 pb-2">
        <Link to={to} className="text-[13px] font-medium text-muted-foreground hover:text-foreground hover:underline">{label}</Link>
        <div className={cn('mt-0.5 text-[26px] leading-8 font-semibold tracking-tight tabular-nums', tone)}>{value}</div>
        <div className="truncate text-xs text-muted-foreground tabular-nums">{detail}</div>
      </div>
      <div className="mt-auto overflow-visible rounded-b-xl">{children}</div>
    </Card>
  )
}
