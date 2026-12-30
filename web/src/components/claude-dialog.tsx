import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { CornerLeftUp, Folder, FolderGit2, Loader2, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

interface Listing { installed: boolean; home: string; asked: string; dir: string; parent: string | null; more: number; folders: { name: string; path: string; git: boolean }[] }
interface Dirs { dirs: { label: string; path: string }[] }

const ROW = 'flex w-full items-center gap-2 px-2.5 py-1.5 text-left font-mono text-xs outline-none hover:bg-muted/50 focus-visible:bg-muted'

/** Pick a folder on the server and start Claude Code in it. `initialDir` empty = the home directory. */
export function ClaudeDialog({ open, initialDir, onClose }: { open: boolean; initialDir: string; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Start Claude Code</DialogTitle><DialogDescription>Runs in a terminal on this server, in the folder you choose. It keeps working when you close the browser.</DialogDescription></DialogHeader>
        {open && <Form initialDir={initialDir} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function Form({ initialDir, onClose }: { initialDir: string; onClose: () => void }) {
  const nav = useNavigate()
  const [dir, setDir] = useState(initialDir)
  const [prompt, setPrompt] = useState(''); const [resume, setResume] = useState(false); const [busy, setBusy] = useState(false)
  const { data, error } = usePoll<Listing>(`/api/claude/folders?dir=${encodeURIComponent(dir)}`)
  const { data: known } = usePoll<Dirs>('/api/terminal/dirs')
  const list = useRef<HTMLDivElement>(null)
  const loading = !error && (!data || data.asked !== dir)
  const short = (p: string) => (data && (p === data.home || p.startsWith(data.home + '/')) ? '~' + p.slice(data.home.length) : p)
  const dirs = known?.dirs ?? []
  useEffect(() => { list.current?.scrollTo({ top: 0 }) }, [data?.dir])

  async function go() {
    if (!data) return; setBusy(true)
    try {
      const { data: r } = await api<{ ok?: boolean; session?: string; dir?: string; error?: string }>('/api/claude/start', { method: 'POST', body: JSON.stringify({ dir: data.dir, prompt, resume }) })
      if (r.ok && r.session && r.dir) { onClose(); nav(`/terminal?${new URLSearchParams({ session: r.session, dir: r.dir })}`) } else toast.error(r.error || 'Could not start Claude Code')
    } catch (e) { toast.error((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <>
      <div className="min-w-0 space-y-3">
        {data && !data.installed && <p className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm">Claude Code is not installed on this server. Open a terminal and run <code className="rounded bg-muted px-1 font-mono text-xs">curl -fsSL https://claude.ai/install.sh | bash</code>.</p>}
        <div className="space-y-1.5">
          <NativeSelect aria-label="Jump to a folder" className="flex w-full" value={data && dirs.some((d) => d.path === data.dir) ? data.dir : ''} onChange={(e) => e.target.value && setDir(e.target.value)}>
            <option value="">Jump to a project or app…</option>
            {dirs.map((d) => <option key={d.path} value={d.path}>{d.label} — {short(d.path)}</option>)}
          </NativeSelect>
          <div className="overflow-hidden rounded-lg border">
            <div className="flex items-center gap-2 border-b bg-muted/40 px-2.5 py-1.5 text-xs">
              <span className="shrink-0 text-muted-foreground">Run in</span>
              <span className="truncate font-mono font-medium" title={data?.dir} aria-live="polite">{data ? short(data.dir) : '…'}</span>
              {loading && <Loader2 className="ml-auto size-3.5 shrink-0 animate-spin text-muted-foreground" />}
            </div>
            <div ref={list} className={cn('h-48 overflow-y-auto py-1', loading && 'opacity-60')} aria-label="Folders">
              {data?.parent && <button type="button" className={cn(ROW, 'text-muted-foreground')} onClick={() => setDir(data.parent!)}><CornerLeftUp className="size-3.5 shrink-0" />Up to {short(data.parent)}</button>}
              {data?.folders.map((f) => (
                <button type="button" key={f.path} className={ROW} onClick={() => setDir(f.path)}>
                  {f.git ? <FolderGit2 className="size-3.5 shrink-0 text-primary" /> : <Folder className="size-3.5 shrink-0 text-muted-foreground" />}<span className="truncate">{f.name}</span>
                </button>
              ))}
              {data && !data.folders.length && <div className="px-2.5 py-1.5 text-xs text-muted-foreground">No folders inside this one.</div>}
              {!!data?.more && <div className="px-2.5 py-1.5 text-xs text-muted-foreground">{data.more} more not shown.</div>}
            </div>
          </div>
          {error && <p role="alert" className="text-xs text-red-500">{error}{data && <> — still using <span className="font-mono">{short(data.dir)}</span></>}</p>}
        </div>
        <Textarea rows={3} maxLength={4000} placeholder="First message (optional), e.g. fix the failing tests" value={prompt} onChange={(e) => setPrompt(e.target.value)} aria-label="First message" className="text-sm" />
        <label className="flex items-center gap-2 text-sm"><Switch checked={resume} onCheckedChange={setResume} />Continue the last conversation in this folder</label>
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!data?.installed || loading || busy} onClick={go}>{busy ? <Loader2 className="animate-spin" /> : <Sparkles />}Start Claude</Button></DialogFooter>
    </>
  )
}
