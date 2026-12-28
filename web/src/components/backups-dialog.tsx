import { useCallback, useEffect, useState } from 'react'
import { CloudUpload, DatabaseBackup, Download, Loader2, RotateCcw, Settings2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { api, type Service } from '@/lib/api'
import { fmtB } from '@/lib/format'
import { cn } from '@/lib/utils'

interface B { file: string; size: number; mtime: number; offsite: boolean }
type Kind = 'sqlite' | 'dir' | 'postgres'
interface Cfg { type?: Kind; path: string; keep?: number }
interface Resp { backups: B[]; config: Cfg | null; postgres: string | null; offsite: { enabled: boolean; bucket: string | null; endpoint: string | null }; intervalHours: number }

export function BackupsDialog({ service, onClose }: { service: Service | null; onClose: () => void }) {
  const [d, setD] = useState<Resp | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [edit, setEdit] = useState(false)
  const [type, setType] = useState<Kind>('sqlite'); const [path, setPath] = useState(''); const [keep, setKeep] = useState('20')
  const [restore, setRestore] = useState<B | null>(null)
  const [result, setResult] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!service) return
    const { data } = await api<Resp>(`/api/services/${service.name}/backups`)
    setD(data)
    if (data.config) { setType(data.config.type ?? 'sqlite'); setPath(data.config.path); setKeep(String(data.config.keep ?? 20)) }
    else if (data.postgres) setType('postgres')
    setEdit(!data.config)
  }, [service])
  useEffect(() => { setD(null); setResult(null); setPath(''); setType('sqlite'); setKeep('20'); load() }, [load])

  async function post(key: string, url: string, body: object) {
    setBusy(key)
    try { return (await api<{ ok?: boolean; error?: string; output?: string }>(url, { method: 'POST', body: JSON.stringify(body) })).data } finally { setBusy(null) }
  }
  async function now() {
    const r = await post('now', `/api/services/${service!.name}/backup`, {})
    if (r.ok) toast.success('Backup created', { description: r.output?.includes('FAILED') ? r.output : undefined }); else toast.error(r.output || 'Backup failed')
    if (r.output?.includes('FAILED')) toast.warning('Off-site upload failed', { description: r.output })
    load()
  }
  async function save(remove = false) {
    const r = await post('save', `/api/services/${service!.name}/backup-config`, remove ? { remove: true } : { type, path, keep })
    if (r.error) toast.error(r.error); else { toast.success(remove ? 'Backups disabled' : 'Backup settings saved'); await load() }
  }
  async function doRestore() {
    const b = restore; setRestore(null); if (!b) return
    const r = await post('restore', `/api/services/${service!.name}/restore`, { file: b.file })
    setResult(r.output || r.error || ''); if (r.ok) toast.success('Restored'); else toast.error('Restore failed'); load()
  }
  async function testOffsite() {
    const r = await post('test', '/api/offsite/test', {})
    if (r.ok) toast.success('Off-site storage works'); else toast.error(r.error || 'Test failed')
  }
  const rows = d?.backups ?? []
  return (
    <Dialog open={!!service} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-3 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Backups · {service?.label}</DialogTitle>
          <DialogDescription>Snapshots are taken automatically every {d?.intervalHours ?? 24} h and before every deploy. The newest {keep || 20} are kept on this server{d?.offsite.enabled ? ' and copied off-site' : ''}.</DialogDescription>
        </DialogHeader>

        {!d && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Loading…</div>}
        {d && edit && (
          <div className="space-y-2 rounded-lg border border-dashed p-3">
            <div className="text-sm font-medium">{d.config ? 'Backup settings' : 'Set up backups for this service'}</div>
            <div className="flex flex-wrap items-center gap-2">
              <ToggleGroup variant="outline" size="sm" value={[type]} onValueChange={(v) => v[0] && setType(v[0] as Kind)} aria-label="What to back up">
                {d.postgres && <ToggleGroupItem value="postgres">PostgreSQL</ToggleGroupItem>}<ToggleGroupItem value="sqlite">SQLite database</ToggleGroupItem><ToggleGroupItem value="dir">Folder (uploads, files)</ToggleGroupItem>
              </ToggleGroup>
              <Input className="h-8 min-w-56 flex-1 font-mono" disabled={type === 'postgres'} placeholder={type === 'sqlite' ? '/var/lib/app/app.sqlite' : '/var/lib/app/uploads'} value={type === 'postgres' ? d.postgres ?? '' : path} onChange={(e) => setPath(e.target.value)} aria-label="Path" />
              <Input className="h-8 w-20 font-mono" inputMode="numeric" value={keep} onChange={(e) => setKeep(e.target.value.replace(/\D/g, ''))} aria-label="Copies to keep" title="Copies to keep" />
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={(type !== 'postgres' && !path.trim()) || !!busy} onClick={() => save()}>{busy === 'save' ? <Loader2 className="animate-spin" /> : null}Save</Button>
              {d.config && <><Button size="sm" variant="ghost" onClick={() => setEdit(false)}>Cancel</Button><Button size="sm" variant="ghost" className="ml-auto text-red-500" disabled={!!busy} onClick={() => save(true)}>Disable backups</Button></>}
            </div>
          </div>
        )}
        {d?.config && !edit && (
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={now} disabled={!!busy}>{busy === 'now' ? <Loader2 className="animate-spin" /> : <DatabaseBackup />}Back up now</Button>
            <Badge variant="outline" className="h-6 max-w-72 gap-1 truncate font-mono text-[11px]">{d.config.type === 'dir' ? 'folder' : d.config.type ?? 'sqlite'} · {d.config.path}</Badge>
            <Button size="icon-sm" variant="ghost" aria-label="Backup settings" onClick={() => setEdit(true)}><Settings2 /></Button>
            <div className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
              <CloudUpload className="size-3.5" />{d.offsite.enabled ? <>Off-site: <span className="font-mono">{d.offsite.bucket}</span></> : 'Off-site not configured'}
              {d.offsite.enabled && <Button size="xs" variant="ghost" disabled={!!busy} onClick={testOffsite}>{busy === 'test' ? <Loader2 className="animate-spin" /> : null}Test</Button>}
            </div>
          </div>
        )}
        {d && !d.offsite.enabled && d.config && <p className="text-xs text-muted-foreground">Backups on the same disk don’t survive a lost server. Add an S3-compatible bucket (AWS S3, Cloudflare R2, Backblaze B2) under <span className="font-mono">"offsite"</span> in config.json — see the README note — to copy each backup off-site automatically.</p>}

        {result && <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/60 p-2 font-mono text-xs">{result}</pre>}
        {d?.config && !rows.length && <div className="py-3 text-center text-sm text-muted-foreground">No backups yet.</div>}
        <div className="overflow-auto">
          {rows.map((b) => (
            <div key={b.file} className="flex items-center gap-3 border-b py-2 text-sm last:border-0">
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-xs">{b.file}</div>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">{new Date(b.mtime).toLocaleString()} · {fmtB(b.size)}{b.offsite && <Badge variant="secondary" className={cn('ml-1 h-4 gap-1 bg-emerald-500/15 px-1.5 text-[10px] text-emerald-500')}><CloudUpload className="size-2.5" />off-site</Badge>}</div>
              </div>
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setRestore(b)}>{busy === 'restore' ? <Loader2 className="animate-spin" /> : <RotateCcw />}Restore</Button>
              <a href={`/api/services/${service?.name}/backups/${b.file}`} download><Button size="sm" variant="outline" tabIndex={-1}><Download />Download</Button></a>
            </div>
          ))}
        </div>
      </DialogContent>
      <AlertDialog open={!!restore} onOpenChange={(o) => !o && setRestore(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Restore this backup?</AlertDialogTitle><AlertDialogDescription>{service?.label} will be stopped, its current data replaced with <span className="font-mono">{restore?.file}</span> from {restore && new Date(restore.mtime).toLocaleString()}, then started again. A safety backup of the current data is taken first. Anything written since that backup is lost.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={doRestore}>Restore</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  )
}
