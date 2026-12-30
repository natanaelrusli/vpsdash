import { useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, Download, Flame, KeyRound, RefreshCw, RotateCcw, ShieldAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PasskeysCard } from '@/components/passkeys-card'
import { JobDialog } from '@/components/job-dialog'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

interface Fw { ufw: { installed: boolean; active: boolean; rules: string[] }; listening: { port: number; addr: string; public: boolean; proc: string; pid: number; label: string }[]; warnings: string[]; canReadPorts: boolean }
interface Sec {
  updates: { total: number; security: number; packages: { name: string; line: string; security: boolean }[] }
  reboot: { required: boolean; packages: string[] }
  ssh: { port: string; passwordAuth: string; rootLogin: string; pubkey: string }
  failed24h: { total: number; top: { ip: string; n: number }[] }
  logins: string[]; fail2ban: boolean; autoUpdates: boolean
}

const Yes = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => <Badge variant="secondary" className={cn('h-5 text-[11px]', ok ? 'bg-emerald-500/15 text-emerald-500' : 'bg-amber-500/15 text-amber-500')}>{children}</Badge>
const Row = ({ k, children }: { k: string; children: React.ReactNode }) => <div className="flex items-center justify-between gap-3 border-b py-2 text-sm last:border-0"><span className="text-muted-foreground">{k}</span><span>{children}</span></div>

export default function Security() {
  const fw = usePoll<Fw>('/api/firewall', 30000)
  const sec = usePoll<Sec>('/api/security', 60000)
  const [job, setJob] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'security' | 'all' | null>(null)
  const [showPk, setShowPk] = useState(false)
  async function update(mode: 'refresh' | 'security' | 'all') {
    const { data } = await api<{ job?: string; error?: string }>('/api/system/updates', { method: 'POST', body: JSON.stringify({ mode }) })
    if (data.job) setJob(data.job); else toast.error(data.error || 'Failed')
  }
  const s = sec.data, f = fw.data
  const warnings = [...(f?.warnings ?? []), ...(s?.reboot.required ? ['A reboot is required to finish applying updates.'] : []), ...(s && s.updates.security > 0 ? [`${s.updates.security} security update(s) are waiting to be installed.`] : [])]
  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Security</h1>
        <p className="text-sm text-muted-foreground">Firewall and exposed ports, pending updates, SSH access, and passkeys for this dashboard.</p>
      </div>

      {warnings.length > 0 && (
        <Card className="gap-2 border-amber-500/40 bg-amber-500/5 px-5 py-4">
          {warnings.map((w) => <div key={w} className="flex items-start gap-2 text-sm"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />{w}</div>)}
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="gap-3 px-5 py-4">
          <div className="flex items-center gap-2"><Flame className="size-4 text-muted-foreground" /><h2 className="text-[15px] font-semibold">Updates</h2>
            <Button size="xs" variant="ghost" className="ml-auto" onClick={() => update('refresh')}><RefreshCw />Check now</Button></div>
          {!s ? <Skeleton className="h-28" /> : (<>
            <div className="grid grid-cols-3 gap-3 rounded-lg bg-muted/50 px-3 py-2.5 text-center">
              <div><div className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">Pending</div><div className="text-lg font-semibold tabular-nums">{s.updates.total}</div></div>
              <div><div className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">Security</div><div className={cn('text-lg font-semibold tabular-nums', s.updates.security > 0 && 'text-amber-500')}>{s.updates.security}</div></div>
              <div><div className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">Reboot</div><div className={cn('text-lg font-semibold', s.reboot.required && 'text-amber-500')}>{s.reboot.required ? 'needed' : 'no'}</div></div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={!s.updates.security} onClick={() => setConfirm('security')}><Download />Install security updates</Button>
              <Button size="sm" variant="outline" disabled={!s.updates.total} onClick={() => setConfirm('all')}>Install all</Button>
              {s.updates.total > 0 && <Button size="sm" variant="ghost" onClick={() => setShowPk((v) => !v)}>{showPk ? 'Hide' : 'Show'} packages</Button>}
            </div>
            {showPk && <div className="max-h-56 overflow-auto rounded-lg border p-2 font-mono text-xs">{s.updates.packages.map((p) => <div key={p.name} className="flex gap-2 py-0.5"><span className="flex-1 truncate">{p.name}</span>{p.security && <span className="text-amber-500">security</span>}</div>)}{s.updates.total > s.updates.packages.length && <div className="pt-1 text-muted-foreground">…and {s.updates.total - s.updates.packages.length} more</div>}</div>}
            {s.reboot.required && <div className="flex items-center gap-2 text-xs text-muted-foreground"><RotateCcw className="size-3.5" />Reboot when convenient (e.g. <span className="font-mono">sudo reboot</span> in the terminal). {s.reboot.packages.slice(0, 3).join(', ')}</div>}
            <div className="flex flex-wrap gap-2 text-xs"><Yes ok={s.autoUpdates}>Unattended upgrades {s.autoUpdates ? 'on' : 'off'}</Yes><Yes ok={s.fail2ban}>fail2ban {s.fail2ban ? 'running' : 'not running'}</Yes></div>
          </>)}
        </Card>

        <Card className="gap-1 px-5 py-4">
          <div className="mb-1 flex items-center gap-2"><KeyRound className="size-4 text-muted-foreground" /><h2 className="text-[15px] font-semibold">SSH &amp; access</h2></div>
          {!s ? <Skeleton className="h-40" /> : (<>
            <Row k="Port">{s.ssh.port}</Row>
            <Row k="Password login"><Yes ok={s.ssh.passwordAuth === 'no'}>{s.ssh.passwordAuth === 'no' ? 'disabled' : s.ssh.passwordAuth}</Yes></Row>
            <Row k="Root login"><Yes ok={s.ssh.rootLogin === 'no' || s.ssh.rootLogin === 'prohibit-password'}>{s.ssh.rootLogin}</Yes></Row>
            <Row k="Failed attempts (24 h)"><span className={cn('tabular-nums', s.failed24h.total > 100 && 'text-amber-500')}>{s.failed24h.total}</span></Row>
            {s.failed24h.top.length > 0 && <div className="py-2 text-xs text-muted-foreground">Top sources: {s.failed24h.top.map((t) => <span key={t.ip} className="mr-2 font-mono">{t.ip} ×{t.n}</span>)}</div>}
            <div className="mt-1 text-xs font-medium text-muted-foreground">Recent logins</div>
            <div className="mt-1 max-h-32 overflow-auto font-mono text-[11px] leading-5 text-muted-foreground">{s.logins.map((l, i) => <div key={i} className="truncate">{l}</div>)}</div>
          </>)}
        </Card>
      </div>

      <PasskeysCard />

      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold"><ShieldAlert className="size-4 text-muted-foreground" />Firewall &amp; open ports</h2>
          {f && <Yes ok={f.ufw.active}>ufw {f.ufw.active ? 'active' : 'inactive'}</Yes>}
        </div>
        <Card className="py-0">
          {!f ? <Skeleton className="h-32" /> : (
            <Table>
              <TableHeader><TableRow><TableHead className="pl-4">Port</TableHead><TableHead>Reachable from</TableHead><TableHead>Process</TableHead><TableHead className="hidden pr-4 sm:table-cell">What</TableHead></TableRow></TableHeader>
              <TableBody>
                {f.listening.map((l) => {
                  const std = [22, 80, 443].includes(l.port)
                  return (
                    <TableRow key={l.port + l.addr}>
                      <TableCell className="pl-4 font-mono tabular-nums">{l.port}</TableCell>
                      <TableCell>{l.public ? <Badge variant="secondary" className={cn('h-5 text-[11px]', std ? 'bg-muted' : 'bg-amber-500/15 text-amber-500')}>{std ? 'internet (expected)' : 'internet'}</Badge> : <Badge variant="secondary" className="h-5 bg-emerald-500/15 text-[11px] text-emerald-500"><CheckCircle2 className="size-3" />localhost only</Badge>}</TableCell>
                      <TableCell className="font-mono text-xs">{l.proc || '—'}</TableCell>
                      <TableCell className="hidden pr-4 text-sm text-muted-foreground sm:table-cell">{l.label}</TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </Card>
        {f && (
          <div className="mt-2 space-y-1 text-xs text-muted-foreground">
            {f.ufw.rules.length > 0 && <div>Rules: {f.ufw.rules.join(' · ')}</div>}
            {!f.ufw.active && <div>To lock this down, in the Terminal: <code className="rounded bg-muted px-1 font-mono">sudo ufw allow OpenSSH &amp;&amp; sudo ufw allow 80,443/tcp &amp;&amp; sudo ufw enable</code> — allow SSH first or you will lock yourself out. This page is read-only on purpose.</div>}
          </div>
        )}
      </div>

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>{confirm === 'security' ? 'Install security updates?' : 'Install all updates?'}</AlertDialogTitle><AlertDialogDescription>Packages are upgraded now. Services such as nginx may restart briefly{confirm === 'all' ? ', and a reboot may be needed afterwards' : ''}. Progress is shown live.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => { const m = confirm; setConfirm(null); if (m) update(m) }}>Install</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <JobDialog jobId={job} onClose={() => setJob(null)} onFinished={() => { sec.reload(); fw.reload() }} />
    </section>
  )
}
