import { NavLink, useLocation } from 'react-router'
import { Activity, ArrowDownUp, Bell, FolderGit2, History, Globe, ListChecks, LayoutDashboard, LogOut, Server, ShieldCheck, TerminalSquare } from 'lucide-react'
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarRail } from '@/components/ui/sidebar'
import { isDown } from '@/components/status-banner'
import { useDashboard } from '@/hooks/use-dashboard'
import { fmtT } from '@/lib/format'
import { VersionBadge } from '@/components/version-badge'

type NavItem = { to: string; title: string; icon: typeof Server }
const MONITOR: NavItem[] = [
  { to: '/', title: 'Overview', icon: LayoutDashboard },
  { to: '/services', title: 'Services', icon: Server },
  { to: '/domains', title: 'Domains', icon: Globe },
  { to: '/bandwidth', title: 'Bandwidth', icon: ArrowDownUp },
  { to: '/security', title: 'Security', icon: ShieldCheck },
  { to: '/processes', title: 'Processes', icon: Activity },
  { to: '/alerts', title: 'Alerts', icon: Bell },
]
const WORK: NavItem[] = [
  { to: '/projects', title: 'Projects', icon: FolderGit2 },
  { to: '/terminal', title: 'Terminal', icon: TerminalSquare },
  { to: '/tasks', title: 'Tasks', icon: ListChecks },
  { to: '/activity', title: 'Activity', icon: History },
]
export const NAV: NavItem[] = [...MONITOR, ...WORK]

export function AppSidebar({ onSignOut }: { onSignOut: () => void }) {
  const { pathname } = useLocation()
  const { data } = useDashboard()
  const issues = data?.services.filter(isDown).length ?? 0
  const s = data?.system
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<NavLink to="/" />}>
              <img src="/kuro.svg" alt="" className="size-8 rounded-lg" />
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate font-semibold">Kuro</span>
                <span className="truncate text-xs text-muted-foreground">{s ? `${s.hostname} · up ${fmtT(Math.floor(s.uptime))}` : 'connecting…'}</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Monitor</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {MONITOR.map((n) => (
                <SidebarMenuItem key={n.to}>
                  <SidebarMenuButton tooltip={n.title} isActive={n.to === '/' ? pathname === '/' : pathname.startsWith(n.to)} render={<NavLink to={n.to} end={n.to === '/'} />}>
                    <n.icon /><span>{n.title}</span>
                  </SidebarMenuButton>
                  {n.to === '/activity' && (data?.activeJobs ?? 0) > 0 && <SidebarMenuBadge className="bg-sky-500/15 text-sky-500">{data?.activeJobs}</SidebarMenuBadge>}
                  {n.to === '/services' && issues > 0 && <SidebarMenuBadge className="bg-red-500/15 text-red-500">{issues}</SidebarMenuBadge>}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Work</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {WORK.map((n) => (
                <SidebarMenuItem key={n.to}>
                  <SidebarMenuButton tooltip={n.title} isActive={n.to === '/' ? pathname === '/' : pathname.startsWith(n.to)} render={<NavLink to={n.to} end={n.to === '/'} />}>
                    <n.icon /><span>{n.title}</span>
                  </SidebarMenuButton>
                  {n.to === '/activity' && (data?.activeJobs ?? 0) > 0 && <SidebarMenuBadge className="bg-sky-500/15 text-sky-500">{data?.activeJobs}</SidebarMenuBadge>}
                  {n.to === '/services' && issues > 0 && <SidebarMenuBadge className="bg-red-500/15 text-red-500">{issues}</SidebarMenuBadge>}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <VersionBadge v={data?.version} />
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton tooltip="Sign out" onClick={onSignOut}><LogOut /><span>Sign out</span></SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
