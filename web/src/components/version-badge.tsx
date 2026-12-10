import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { VersionInfo } from '@/lib/api'

/** "v0.1.0" — plus "+N" commits and the short sha when running ahead of the tagged release, "*" when the tree has local edits. */
export function VersionBadge({ v }: { v: VersionInfo | undefined }) {
  if (!v) return null
  const exact = !!v.tag && v.ahead === 0
  const label = `v${v.version}${v.ahead ? `+${v.ahead}` : ''}${v.dirty ? '*' : ''}`
  const lines = [
    `Kuro v${v.version}`,
    exact ? `Tagged release ${v.tag}` : v.tag ? `${v.ahead} commit${v.ahead === 1 ? '' : 's'} after ${v.tag}` : 'No release tag found',
    v.sha ? `Commit ${v.sha}${v.branch ? ` on ${v.branch}` : ''}` : '',
    v.date ? `Committed ${new Date(v.date).toLocaleString()}` : '',
    v.dirty ? 'Running with uncommitted local changes' : '',
  ].filter(Boolean)
  return (
    <Tooltip>
      <TooltipTrigger render={<div className="flex items-center justify-between gap-2 px-2 pb-1 text-[11px] text-muted-foreground group-data-[collapsible=icon]:hidden" />}>
        <span>Kuro</span>
        <span className="font-mono tabular-nums">{label}{v.sha && !exact ? ` · ${v.sha}` : ''}</span>
      </TooltipTrigger>
      <TooltipContent side="right" className="whitespace-pre-line">{lines.join('\n')}</TooltipContent>
    </Tooltip>
  )
}
