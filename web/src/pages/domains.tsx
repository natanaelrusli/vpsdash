import { useState } from 'react'
import { Link } from 'react-router'
import { RefreshCw, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { SiteDeploys } from '@/components/site-deploys'
import { UptimeMonitors } from '@/components/uptime-monitors'
import { JobDialog } from '@/components/job-dialog'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

interface Cert { name: string; domains: string[]; notAfter: number | null; daysLeft: number | null }
interface Target { host: string; tls: boolean; checked: boolean; ok: boolean | null; status: number | null; ms: number | null; error: string | null; at: number | null; uptime: number | null; samples: number }
interface Data { certs: Cert[]; certbotTimer: boolean; warnDays: number; targets: Target[] }

const daysTone = (d: number | null, warn: number) => (d == null ? '' : d < 7 ? 'bg-red-500/15 text-red-500' : d < warn ? 'bg-amber-500/15 text-amber-500' : 'bg-emerald-500/15 text-emerald-500')

export default function Domains() {
  const { data, reload } = usePoll<Data>('/api/domains-overview', 15000)
  const [job, setJob] = useState<string | null>(null)
  async function renew(dryRun: boolean) {
    const { data: r } = await api<{ job: string }>('/api/certs/renew', { method: 'POST', body: JSON.stringify({ dryRun }) })
    setJob(r.job)
  }
  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Domains &amp; certificates</h1>
        <p className="text-sm text-muted-foreground">Deploy the project behind each domain, and see its public uptime and HTTPS certificate. Assign subdomains from the <Link to="/services" className="underline">Services</Link> page (⋯ → Domains).</p>
      </div>

      <SiteDeploys />

      <div>
        <h2 className="mb-3 text-[15px] font-semibold">Public uptime</h2>
        <UptimeMonitors />
        <p className="mt-2 text-xs text-muted-foreground">Probed from this server every minute over the public internet (DNS → TLS → nginx → app). An alert fires after 3 failed checks. History is kept for 30 days.</p>
      </div>
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-semibold">Certificates</h2>
          {data && <Badge variant="secondary" className={cn('h-5 gap-1 text-[11px]', data.certbotTimer ? 'bg-emerald-500/15 text-emerald-500' : 'bg-red-500/15 text-red-500')}><RefreshCw className="size-3" />Auto-renew {data.certbotTimer ? 'on' : 'OFF'}</Badge>}
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="outline" onClick={() => renew(true)}>Test renewal</Button>
            <Button size="sm" onClick={() => renew(false)}><ShieldCheck />Renew now</Button>
          </div>
        </div>
        <Card className="py-0">
          {!data ? <Skeleton className="h-24" /> : !data.certs.length ? <div className="px-5 py-6 text-sm text-muted-foreground">No Let’s Encrypt certificates found.</div> : (
            <Table>
              <TableHeader><TableRow><TableHead className="pl-4">Certificate</TableHead><TableHead>Covers</TableHead><TableHead>Expires</TableHead><TableHead className="pr-4 text-right">Days left</TableHead></TableRow></TableHeader>
              <TableBody>
                {data.certs.map((c) => (
                  <TableRow key={c.name}>
                    <TableCell className="pl-4 font-mono text-sm">{c.name}</TableCell>
                    <TableCell className="max-w-96 whitespace-normal text-xs text-muted-foreground">{c.domains.join(', ')}</TableCell>
                    <TableCell className="text-sm tabular-nums">{c.notAfter ? new Date(c.notAfter).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—'}</TableCell>
                    <TableCell className="pr-4 text-right"><Badge variant="secondary" className={cn('tabular-nums', daysTone(c.daysLeft, data.warnDays))}>{c.daysLeft ?? '—'}</Badge></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
        {data && <p className="mt-2 text-xs text-muted-foreground">Alerts fire when a certificate has fewer than {data.warnDays} days left (checked every 15 minutes).</p>}
      </div>

      <JobDialog jobId={job} onClose={() => setJob(null)} onFinished={() => reload()} />
    </section>
  )
}
