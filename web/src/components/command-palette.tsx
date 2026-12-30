import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { LogOut, RotateCw, ScrollText, Search, Sparkles, SunMoon } from 'lucide-react'
import { useTheme } from 'next-themes'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { NAV } from '@/components/app-sidebar'
import { useDashboard } from '@/hooks/use-dashboard'
import { cn } from '@/lib/utils'

interface Item { id: string; group: string; title: string; hint?: string; words: string; icon: typeof Search; run: () => void }

export function CommandPalette({ open, onOpenChange, onSignOut }: { open: boolean; onOpenChange: (o: boolean) => void; onSignOut: () => void }) {
  const [q, setQ] = useState(''); const [at, setAt] = useState(0)
  const nav = useNavigate(); const { data } = useDashboard(); const { resolvedTheme, setTheme } = useTheme()
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k' && !(e.target as HTMLElement).closest?.('.xterm')) { e.preventDefault(); onOpenChange(!open) } }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [open, onOpenChange])
  useEffect(() => { if (open) { setQ(''); setAt(0) } }, [open])

  const items = useMemo<Item[]>(() => [
    ...NAV.map((n) => ({ id: n.to, group: 'Go to', title: n.title, words: n.words ?? '', icon: n.icon, run: () => nav(n.to) })),
    ...(data?.services ?? []).flatMap((s) => [
      { id: 'logs' + s.name, group: 'Services', title: `Logs: ${s.label}`, hint: s.unit, words: s.unit, icon: ScrollText, run: () => nav(`/logs?unit=${encodeURIComponent(s.unit)}`) },
      ...(s.actions.includes('restart') ? [{ id: 'restart' + s.name, group: 'Services', title: `Restart ${s.label}…`, hint: s.unit, words: s.unit, icon: RotateCw, run: () => nav(`/services?restart=${s.name}`) }] : []),
    ]),
    { id: 'claude', group: 'Kuro', title: 'Start Claude Code…', words: 'ai agent session folder', icon: Sparkles, run: () => nav('/terminal?claude=') },
    { id: 'theme', group: 'Kuro', title: resolvedTheme === 'dark' ? 'Use light theme' : 'Use dark theme', words: 'appearance mode', icon: SunMoon, run: () => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark') },
    { id: 'out', group: 'Kuro', title: 'Sign out', words: 'log out logout', icon: LogOut, run: onSignOut },
  ], [data, nav, resolvedTheme, setTheme, onSignOut])
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = items.filter((i) => terms.every((t) => `${i.title} ${i.words}`.toLowerCase().includes(t)))
  const sel = Math.min(at, shown.length - 1)
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [sel, q])
  const go = (i?: Item) => { if (!i) return; onOpenChange(false); i.run() }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="top-[12vh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogTitle className="sr-only">Search pages and actions</DialogTitle>
        <div className="flex items-center gap-2.5 border-b px-4">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input autoFocus role="combobox" aria-expanded aria-controls="palette" aria-activedescendant={shown[sel] ? `cmd-${shown[sel].id}` : undefined} aria-label="Search pages and actions" placeholder="Search pages, services, actions…" className="h-12 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground" value={q}
            onChange={(e) => { setQ(e.target.value); setAt(0) }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setAt(shown.length ? (sel + 1) % shown.length : 0) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(shown.length ? (sel - 1 + shown.length) % shown.length : 0) }
              else if (e.key === 'Enter') { e.preventDefault(); go(shown[sel]) }
            }} />
        </div>
        <div ref={list} id="palette" role="listbox" className="max-h-[min(24rem,60vh)] overflow-y-auto p-1.5">
          {!shown.length && <div className="px-3 py-8 text-center text-sm text-muted-foreground">Nothing matches “{q}”.</div>}
          {shown.map((i, k) => (
            <div key={i.id}>
              {(k === 0 || shown[k - 1].group !== i.group) && <div className="px-2.5 pt-2 pb-1 text-xs font-medium text-muted-foreground">{i.group}</div>}
              <div id={`cmd-${i.id}`} role="option" aria-selected={k === sel} onMouseMove={() => setAt(k)} onClick={() => go(i)} className={cn('flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm', k === sel && 'bg-accent')}>
                <i.icon className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{i.title}</span>
                {i.hint && <span className="ml-auto truncate font-mono text-xs text-muted-foreground">{i.hint}</span>}
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
