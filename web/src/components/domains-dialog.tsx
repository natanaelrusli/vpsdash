import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, CornerDownRight, ExternalLink, Globe, Loader2, Lock, LockOpen, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { api, type DomainRow, type Service } from '@/lib/api'
import { cn } from '@/lib/utils'

interface Res { ok?: boolean; error?: string; warning?: string; output?: string }
type Mode = 'serve' | 'redirect'

function DnsBadge({ d, ip }: { d: DomainRow; ip: string | null }) {
  const tone = d.dns === 'ok' ? 'bg-emerald-500/15 text-emerald-500' : d.dns === 'none' ? 'bg-red-500/15 text-red-500' : 'bg-amber-500/15 text-amber-500'
  const text = d.dns === 'ok' ? 'DNS ok' : d.dns === 'none' ? 'No DNS record' : 'DNS elsewhere'
  const title = d.dns === 'ok' ? `Resolves to ${d.ips.join(', ')}` : d.dns === 'none' ? `Create an A record for ${d.host}${ip ? ` pointing to ${ip}` : ''}` : `Resolves to ${d.ips.join(', ')}${ip ? `, not ${ip}` : ''}`
  return <Badge variant="secondary" title={title} className={cn('h-5 px-1.5 text-[11px] font-medium', tone)}>{text}</Badge>
}

export function DomainsDialog({ service, onClose, onChanged }: { service: Service | null; onClose: () => void; onChanged: () => void }) {
  const [rows, setRows] = useState<DomainRow[] | null>(null)
  const [meta, setMeta] = useState<{ serverIp: string | null; root: string | null }>({ serverIp: null, root: null })
  const [busy, setBusy] = useState<string | null>(null)
  const [host, setHost] = useState('')
  const [port, setPort] = useState('')
  const [tls, setTls] = useState(true)
  const [aliasFor, setAliasFor] = useState<string | null>(null)
  const [aHost, setAHost] = useState('')
  const [aMode, setAMode] = useState<Mode>('serve')

  const load = useCallback(async () => {
    if (!service) return
    const { data } = await api<{ domains: DomainRow[]; serverIp: string | null; root: string | null }>(`/api/services/${service.name}/domains`)
    setRows(data.domains ?? []); setMeta({ serverIp: data.serverIp, root: data.root })
  }, [service])
  useEffect(() => { setRows(null); setHost(''); setAliasFor(null); setAHost(''); setPort(service?.port ? String(service.port) : ''); setTls(true); load() }, [service, load])

  async function call(key: string, path: string, body: object, ok: string) {
    setBusy(key)
    try {
      const { data: r } = await api<Res>(path, { method: 'POST', body: JSON.stringify(body) })
      if (r.error && r.ok === false && !r.output) toast.error(r.error)
      else if (r.ok === false || r.warning) toast.warning(r.warning || r.error, { description: r.output?.slice(-300) })
      else toast.success(ok)
      await load(); onChanged()
      return r.ok !== false && !r.error
    } catch (e) { toast.error((e as Error).message); return false } finally { setBusy(null) }
  }
  const addPrimary = async () => { if (await call('add', '/api/domains', { service: service?.name, host, port, tls }, 'Domain added')) setHost('') }
  const addAlias = async () => { if (aliasFor && await call('alias', '/api/domains/alias', { primary: aliasFor, host: aHost, mode: aMode }, 'Alias added')) { setAHost(''); setAliasFor(null) } }

  const primaries = rows?.filter((r) => r.kind === 'primary') ?? []
  const suffix = meta.root ? `.${meta.root}` : ''
  return (
    <Dialog open={!!service} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-3 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Domains · {service?.label}</DialogTitle>
          <DialogDescription>Serve this service on its own subdomain (nginx reverse proxy + free HTTPS). Aliases are extra names for the same site — either served directly or redirected to the main domain.</DialogDescription>
        </DialogHeader>

        <div className="overflow-auto">
          {!rows && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Loading…</div>}
          {rows && !rows.length && <div className="py-4 text-center text-sm text-muted-foreground">No domain assigned yet.</div>}
          {primaries.map((p) => (
            <div key={p.id} className="mb-3 rounded-lg border">
              {[p, ...rows!.filter((r) => r.kind === 'alias' && r.primary === p.id)].map((d) => (
                <div key={d.id} className={cn('flex flex-wrap items-center gap-2 border-b px-3 py-2 text-sm last:border-0', d.kind === 'alias' && 'bg-muted/30 pl-4')}>
                  {d.kind === 'alias' ? <CornerDownRight className="size-3.5 text-muted-foreground" /> : <Globe className="size-4 text-primary" />}
                  <a href={`${d.tls ? 'https' : 'http'}://${d.host}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono hover:underline">{d.host}<ExternalLink className="size-3 text-muted-foreground" /></a>
                  {d.kind === 'primary'
                    ? <Badge variant="outline" className="h-5 px-1.5 font-mono text-[11px]">→ :{d.port}</Badge>
                    : <Badge variant="outline" className="h-5 px-1.5 text-[11px]">{d.mode === 'redirect' ? 'redirects' : 'serves'}</Badge>}
                  <Badge variant="secondary" className={cn('h-5 gap-1 px-1.5 text-[11px] font-medium', d.tls ? 'bg-emerald-500/15 text-emerald-500' : 'bg-amber-500/15 text-amber-500')}>{d.tls ? <Lock className="size-3" /> : <LockOpen className="size-3" />}{d.tls ? 'HTTPS' : 'HTTP only'}</Badge>
                  <DnsBadge d={d} ip={meta.serverIp} />
                  <div className="ml-auto flex items-center gap-1">
                    {d.kind === 'alias' && (
                      <Button size="xs" variant="ghost" disabled={!!busy} onClick={() => call('m' + d.id, `/api/domains/${d.id}/update`, { mode: d.mode === 'serve' ? 'redirect' : 'serve' }, 'Alias updated')}>{busy === 'm' + d.id ? <Loader2 className="animate-spin" /> : <ArrowRight />}{d.mode === 'serve' ? 'Make redirect' : 'Serve directly'}</Button>
                    )}
                    {!d.tls && <Button size="xs" variant="outline" disabled={!!busy} title="Request a Let's Encrypt certificate covering this domain and its aliases" onClick={() => call('c' + d.id, `/api/domains/${d.id}/cert`, {}, 'Certificate issued')}>{busy === 'c' + d.id ? <Loader2 className="animate-spin" /> : <ShieldCheck />}Get HTTPS</Button>}
                    <Button size="icon-xs" variant="ghost" aria-label={`Remove ${d.host}`} disabled={!!busy} onClick={() => { if (d.kind === 'alias' || confirm(`Remove ${d.host}${rows!.some((r) => r.primary === d.id) ? ' and its aliases' : ''}? The service itself is not affected.`)) call('d' + d.id, `/api/domains/${d.id}/delete`, {}, 'Removed') }}>{busy === 'd' + d.id ? <Loader2 className="animate-spin" /> : <Trash2 className="text-red-500" />}</Button>
                  </div>
                </div>
              ))}
              {aliasFor === p.id ? (
                <div className="flex flex-wrap items-center gap-2 border-t bg-muted/30 px-3 py-2">
                  <Input autoFocus className="h-8 min-w-48 flex-1 font-mono" placeholder={`alias${suffix || '.example.com'}`} value={aHost} onChange={(e) => setAHost(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && aHost && addAlias()} aria-label="Alias hostname" />
                  <ToggleGroup variant="outline" size="sm" value={[aMode]} onValueChange={(v) => v[0] && setAMode(v[0] as Mode)} aria-label="Alias mode">
                    <ToggleGroupItem value="serve" title="Same site on both names">Serve</ToggleGroupItem>
                    <ToggleGroupItem value="redirect" title={`301 redirect to ${p.host}`}>Redirect</ToggleGroupItem>
                  </ToggleGroup>
                  <Button size="sm" disabled={!aHost.trim() || !!busy} onClick={addAlias}>{busy === 'alias' ? <Loader2 className="animate-spin" /> : <Plus />}Add alias</Button>
                  <Button size="sm" variant="ghost" onClick={() => setAliasFor(null)}>Cancel</Button>
                </div>
              ) : (
                <div className="border-t px-3 py-1.5"><Button size="xs" variant="ghost" onClick={() => { setAliasFor(p.id); setAHost('') }}><Plus />Add alias</Button></div>
              )}
            </div>
          ))}
        </div>

        <div className="space-y-2 rounded-lg border border-dashed p-3">
          <div className="text-sm font-medium">Assign a new subdomain</div>
          <div className="flex flex-wrap items-center gap-2">
            <Input className="h-8 min-w-48 flex-1 font-mono" placeholder={`app${suffix || '.example.com'}`} value={host} onChange={(e) => setHost(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && host && port && addPrimary()} aria-label="Hostname" />
            <Input className="h-8 w-24 font-mono" inputMode="numeric" placeholder="port" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} aria-label="Upstream port" />
            <label className="flex items-center gap-2 text-xs text-muted-foreground"><Switch size="sm" checked={tls} onCheckedChange={setTls} />HTTPS</label>
            <Button size="sm" disabled={!host.trim() || !port || !!busy} onClick={addPrimary}>{busy === 'add' ? <Loader2 className="animate-spin" /> : <Plus />}Assign</Button>
          </div>
          <p className="text-xs text-muted-foreground">Proxies to <span className="font-mono">127.0.0.1:{port || 'port'}</span>. Point the hostname's DNS A record at {meta.serverIp ? <span className="font-mono">{meta.serverIp}</span> : 'this server'} first — HTTPS issuance needs it to resolve.</p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
