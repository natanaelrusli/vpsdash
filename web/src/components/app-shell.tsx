import { Suspense, useState } from 'react'
import { Link, Outlet, useLocation } from 'react-router'
import { Moon, Search, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { AppSidebar, NAV } from '@/components/app-sidebar'
import { CommandPalette } from '@/components/command-palette'
import { ErrorBoundary } from '@/components/error-boundary'
import { useDashboard } from '@/hooks/use-dashboard'
import { cn } from '@/lib/utils'

const MOD = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl '

function Connection() {
  const { updated, offline } = useDashboard()
  const time = updated?.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  return (
    <div role="status" className={cn('flex items-center gap-1.5 text-xs tabular-nums', offline ? 'font-medium text-red-500' : 'text-muted-foreground max-sm:hidden')}>
      <span className={cn('size-1.5 rounded-full', offline ? 'bg-red-500' : updated ? 'bg-emerald-500' : 'bg-muted-foreground/50')} />
      {offline ? <>Connection lost<span className="font-normal max-md:hidden">{time && `, showing ${time}`}</span></> : updated ? `Updated ${time}` : 'Connecting…'}
    </div>
  )
}

export function AppShell({ onSignOut }: { onSignOut: () => void }) {
  const { pathname } = useLocation()
  const { resolvedTheme, setTheme } = useTheme()
  const [palette, setPalette] = useState(false)
  const known = pathname === '/' || NAV.some((n) => n.to !== '/' && pathname.startsWith(n.to))
  return (
    <SidebarProvider>
      <AppSidebar onSignOut={onSignOut} />
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur">
          <SidebarTrigger className="-ml-1" />
          <button onClick={() => setPalette(true)} className="flex h-8 w-full max-w-72 items-center gap-2 rounded-lg border bg-card px-2.5 text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
            <Search className="size-3.5 shrink-0" /><span className="truncate">Search or jump to…</span><kbd className="ml-auto font-sans text-xs whitespace-nowrap max-sm:hidden">{MOD}K</kbd>
          </button>
          <div className="ml-auto flex items-center gap-3">
            <Connection />
            <Button variant="ghost" size="icon" aria-label={resolvedTheme === 'dark' ? 'Use light theme' : 'Use dark theme'} onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}>{resolvedTheme === 'dark' ? <Sun /> : <Moon />}</Button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 pt-6 pb-16 sm:px-6">
          {known ? <ErrorBoundary key={pathname}><Suspense fallback={<div className="space-y-5"><Skeleton className="h-12 w-72" /><Skeleton className="h-64 rounded-xl" /></div>}><Outlet /></Suspense></ErrorBoundary>
            : <p className="py-10 text-center text-muted-foreground">Page not found. <Link className="underline" to="/">Back to overview</Link></p>}
        </main>
      </SidebarInset>
      <CommandPalette open={palette} onOpenChange={setPalette} onSignOut={onSignOut} />
    </SidebarProvider>
  )
}
