import { useEffect, useState } from 'react'
import { Loader2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api, type Service } from '@/lib/api'

interface Tag { tag: string; sha: string; date: string; subject: string }
interface Versions { current: { ref: string; sha: string; tag: string }; tags: Tag[] }
interface Props { service: Service | null; onClose: () => void; onDeploy: (s: Service, ref: string, backup: boolean) => void }
interface Check { branch: string; ahead: number; behind: number; dirty: number; backup: boolean }

export function DeployDialog({ service, onClose, onDeploy }: Props) {
  const [v, setV] = useState<Versions | null>(null)
  const [failed, setFailed] = useState(false)
  const [ref, setRef] = useState('') // '' = latest on the tracked branch
  const [chk, setChk] = useState<Check | null>(null)
  const [backup, setBackup] = useState(true)

  useEffect(() => {
    setV(null); setFailed(false); setRef(''); setChk(null); setBackup(true)
    if (!service) return
    let live = true
    api<Check>(`/api/services/${service.name}/check`).then(({ status, data }) => live && status === 200 && setChk(data)).catch(() => {})
    api<Versions>(`/api/services/${service.name}/versions`).then(({ status, data }) => {
      if (!live) return
      if (status === 200) setV(data); else setFailed(true)
    }).catch(() => live && setFailed(true))
    return () => { live = false }
  }, [service])

  const cur = v?.current
  const running = cur ? (cur.tag ? `${cur.tag} (${cur.sha})` : `${cur.sha} on ${cur.ref}`) : '…'
  const pinned = cur?.ref === 'detached'

  return (
    <Dialog open={!!service} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Deploy {service?.label}</DialogTitle>
          <DialogDescription>
            Choose a GitHub release tag to deploy, or the latest code. Currently running <span className="font-mono">{running}</span>{pinned && ' (pinned)'}.
          </DialogDescription>
        </DialogHeader>
        {!v && !failed && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Loading versions…</div>}
        {failed && <div className="text-sm text-red-500">Could not load versions from GitHub. You can still deploy the latest code.</div>}
        {(v || failed) && (
          <div className="flex flex-col gap-2">
            <label htmlFor="deploy-ref" className="text-sm font-medium">Version</label>
            <select
              id="deploy-ref" value={ref} onChange={(e) => setRef(e.target.value)}
              className="h-9 w-full rounded-lg border bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">Latest (pull newest commits)</option>
              {v?.tags.map((t) => (
                <option key={t.tag} value={t.tag}>{t.tag} · {t.date}{t.tag === cur?.tag ? ' · running' : ''}</option>
              ))}
            </select>
            {ref && <div className="text-xs text-muted-foreground">{v?.tags.find((t) => t.tag === ref)?.subject}</div>}
            {ref && <div className="text-xs text-amber-500">Pins the server to this tag. Database migrations only move forward, so rolling back across a schema change may need a manual restore.</div>}
          </div>
        )}
        {chk && (chk.dirty > 0 || chk.ahead > 0 || chk.branch === 'detached') && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-500">
            Pre-deploy check:
            {chk.dirty > 0 && <div>• {chk.dirty} uncommitted file(s) on the server. They are built as they are, and may block switching versions.</div>}
            {chk.ahead > 0 && <div>• The server is {chk.ahead} commit(s) ahead of GitHub (not pushed). Deploying a tag will leave those out.</div>}
            {chk.branch === 'detached' && <div>• Currently pinned to a version. “Latest” will return to the main branch.</div>}
          </div>
        )}
        {chk?.backup && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} />Back up the database first (recommended)</label>
        )}
        <div className="text-xs text-muted-foreground">If the app is not healthy after deploying, Kuro automatically rolls back to the previous version.</div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!v && !failed} onClick={() => service && onDeploy(service, ref, chk?.backup ? backup : false)}><Upload />{ref ? `Deploy ${ref}` : 'Deploy latest'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
