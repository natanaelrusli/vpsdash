import { useState } from 'react'
import { toast } from 'sonner'
import { Fingerprint, Loader2, Plus, Trash2 } from 'lucide-react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { usePoll } from '@/hooks/use-poll'
import { api } from '@/lib/api'
import { addPasskey, deviceName, passkeysSupported } from '@/lib/passkey'

interface Key { id: string; name: string; rpId: string; created: number; lastUsed: number | null; synced: boolean }
const day = (t: number) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })

export function PasskeysCard() {
  const { data, error, reload } = usePoll<{ host: string; keys: Key[] }>('/api/passkeys')
  const [name, setName] = useState(deviceName); const [busy, setBusy] = useState(false); const [del, setDel] = useState<Key | null>(null)
  async function add() {
    setBusy(true); const e = await addPasskey(name); setBusy(false)
    if (e) toast.error(e); else { toast.success('Passkey added. Use it the next time you sign in.'); reload() }
  }
  async function remove(k: Key) {
    const { data: r } = await api<{ ok?: boolean; error?: string }>('/api/passkeys/delete', { method: 'POST', body: JSON.stringify({ id: k.id }) })
    if (r.ok) toast.success(`${k.name} removed`); else toast.error(r.error || 'Could not remove it'); reload()
  }
  return (
    <Card className="gap-3 px-5 py-4">
      <div>
        <h2 className="flex items-center gap-2 text-[15px] font-semibold"><Fingerprint className="size-4 text-muted-foreground" />Passkeys</h2>
        <p className="mt-1 text-sm text-muted-foreground">Sign in to this dashboard with a fingerprint, face or screen lock. The password keeps working.</p>
      </div>
      {error ? <p className="text-sm text-red-500">{error}</p> : !data ? <Skeleton className="h-12" /> : data.keys.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {data.keys.map((k) => (
            <li key={k.id} className="flex items-center gap-3 py-2 pr-2 pl-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{k.name}</div>
                <div className="text-xs text-muted-foreground">Added {day(k.created)} · {k.lastUsed ? `last used ${day(k.lastUsed)}` : 'not used yet'}{k.synced && ' · synced by your password manager'}{k.rpId !== data.host && <> · only for <span className="font-mono">{k.rpId}</span></>}</div>
              </div>
              <Button size="icon-sm" variant="ghost" aria-label={`Remove ${k.name}`} onClick={() => setDel(k)}><Trash2 className="text-red-500" /></Button>
            </li>
          ))}
        </ul>
      )}
      {passkeysSupported()
        ? <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add() }}>
            <Input className="max-w-64" aria-label="Name for the new passkey" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" variant="outline" disabled={busy || !name.trim()}>{busy ? <Loader2 className="animate-spin" /> : <Plus />}Add passkey</Button>
          </form>
        : <p className="text-xs text-muted-foreground">To add one, open the dashboard at its HTTPS address in a browser that supports passkeys.</p>}
      <AlertDialog open={!!del} onOpenChange={(o) => !o && setDel(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Remove {del?.name}?</AlertDialogTitle><AlertDialogDescription>It can no longer sign in, and other browsers signed in with it are signed out. Your device may keep listing the passkey until you delete it there too.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => { const k = del; setDel(null); if (k) remove(k) }}>Remove</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
