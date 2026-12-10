import { Link, Outlet, useLocation } from 'react-router'
import { Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage } from '@/components/ui/breadcrumb'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { AppSidebar, NAV } from '@/components/app-sidebar'
import { useDashboard } from '@/hooks/use-dashboard'

export function AppShell({ onSignOut }: { onSignOut: () => void }) {
  const { pathname } = useLocation()
  const { resolvedTheme, setTheme } = useTheme()
  const { updated } = useDashboard()
  const page = NAV.find((n) => (n.to === '/' ? pathname === '/' : pathname.startsWith(n.to)))?.title ?? 'Not found'
  return (
    <SidebarProvider>
      <AppSidebar onSignOut={onSignOut} />
      <SidebarInset>
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 bg-background/85 px-4 backdrop-blur">
          <SidebarTrigger className="-ml-1" />
          <Breadcrumb>
            <BreadcrumbList><BreadcrumbItem><BreadcrumbPage>{page}</BreadcrumbPage></BreadcrumbItem></BreadcrumbList>
          </Breadcrumb>
          <div className="ml-auto hidden items-center gap-1.5 text-xs text-muted-foreground/80 sm:flex">
            <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
            {updated ? 'Updated ' + updated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'connecting…'}
          </div>
          <Button variant="outline" size="icon" className="max-sm:ml-auto" aria-label="Toggle theme" onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}>{resolvedTheme === 'dark' ? <Sun /> : <Moon />}</Button>
        </header>
        <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 pb-16 pt-5 sm:px-6">
          {pathname !== '/' && !NAV.some((n) => pathname.startsWith(n.to) && n.to !== '/') ? <p className="py-10 text-center text-muted-foreground">Page not found. <Link className="underline" to="/">Back to overview</Link></p> : <Outlet />}
        </main>
      </SidebarInset>
    </SidebarProvider>
  )
}
