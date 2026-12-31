import { NavLink, useLocation } from 'react-router'
import { Activity, ArrowDownUp, Bell, ChartLine, FolderGit2, History, Globe, ListChecks, LayoutDashboard, LogOut, Package, ScrollText, Server, ShieldCheck, TerminalSquare } from 'lucide-react'
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarRail, useSidebar } from '@/components/ui/sidebar'
import { needsAttention } from '@/components/status-banner'
import { useDashboard } from '@/hooks/use-dashboard'
import { fmtT } from '@/lib/format'
import { VersionBadge } from '@/components/version-badge'

type NavItem = { to: string; title: string; icon: typeof Server; /** extra search terms for the command palette */ words?: string }
const MONITOR: NavItem[] = [
  { to: '/', title: 'Overview', icon: LayoutDashboard, words: 'home dashboard' },
  { to: '/metrics', title: 'Metrics', icon: ChartLine, words: 'history cpu memory disk load graphs' },
  { to: '/services', title: 'Services', icon: Server, words: 'systemd deploy restart' },
  { to: '/processes', title: 'Processes', icon: Activity, words: 'top kill pid' },
  { to: '/logs', title: 'Logs', icon: ScrollText, words: 'journal errors' },
  { to: '/alerts', title: 'Alerts', icon: Bell, words: 'notifications telegram webhook thresholds mute' },
]
const NETWORK: NavItem[] = [
  { to: '/domains', title: 'Domains', icon: Globe, words: 'uptime certificates https pull deploy latest site' },
  { to: '/bandwidth', title: 'Bandwidth', icon: ArrowDownUp, words: 'network traffic quota' },
  { to: '/security', title: 'Security', icon: ShieldCheck, words: 'firewall updates ports passkey fingerprint login' },
]
const WORK: NavItem[] = [
  { to: '/apps', title: 'Apps', icon: Package, words: 'runner deploy build mac release rollback environment' },
  { to: '/projects', title: 'Projects', icon: FolderGit2, words: 'git clone' },
  { to: '/terminal', title: 'Terminal', icon: TerminalSquare, words: 'shell tmux' },
  { to: '/tasks', title: 'Tasks', icon: ListChecks, words: 'background commands' },
  { to: '/activity', title: 'Activity', icon: History, words: 'jobs timers scheduled' },
]
const GROUPS = [['Monitor', MONITOR], ['Network', NETWORK], ['Work', WORK]] as const
export const NAV: NavItem[] = [...MONITOR, ...NETWORK, ...WORK]

export function AppSidebar({ onSignOut }: { onSignOut: () => void }) {
  const { pathname } = useLocation()
  const { data } = useDashboard()
  const { setOpenMobile } = useSidebar()
  const badges: Record<string, [number, string]> = {
    '/services': [data?.services.filter(needsAttention).length ?? 0, 'bg-red-500/15 text-red-500'],
    '/alerts': [data?.activeAlerts ?? 0, 'bg-red-500/15 text-red-500'],
    '/activity': [data?.activeJobs ?? 0, 'bg-sky-500/15 text-sky-500'],
  }
  const s = data?.system
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<NavLink to="/" />}>
              <img src="/kuro.svg" alt="" className="size-8 rounded-lg ring-1 ring-foreground/10" />
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate font-semibold">Kuro</span>
                <span className="truncate text-xs text-muted-foreground">{s ? `${s.hostname} · up ${fmtT(Math.floor(s.uptime))}` : 'connecting…'}</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {GROUPS.map(([label, items]) => (
          <SidebarGroup key={label}>
            <SidebarGroupLabel>{label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {items.map((n) => (
                  <SidebarMenuItem key={n.to}>
                    <SidebarMenuButton tooltip={n.title} isActive={n.to === '/' ? pathname === '/' : pathname.startsWith(n.to)} onClick={() => setOpenMobile(false)} render={<NavLink to={n.to} end={n.to === '/'} />}>
                      <n.icon /><span>{n.title}</span>
                    </SidebarMenuButton>
                    {badges[n.to]?.[0] > 0 && <SidebarMenuBadge className={badges[n.to][1]}>{badges[n.to][0]}</SidebarMenuBadge>}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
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
