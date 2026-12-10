import { useState } from 'react'
import { toast } from 'sonner'
import { Bell, CheckCircle2, Loader2, Send, Unplug, Webhook } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

export interface NotifyConfig {
  telegram: { configured: boolean; bot: string | null; chatId: string; tokenHint: string } | null
  webhook: { host: string; hint: string } | null
}
interface Res { ok?: boolean; error?: string; bot?: string; chats?: { id: string; type: string; name: string }[] }

function TelegramDialog({ open, cfg, onClose, onSaved }: { open: boolean; cfg: NotifyConfig['telegram']; onClose: () => void; onSaved: () => void }) {
  const [token, setToken] = useState(''); const [chat, setChat] = useState(cfg?.chatId ?? '')
  const [chats, setChats] = useState<NonNullable<Res['chats']> | null>(null); const [busy, setBusy] = useState<string | null>(null)
  const hasToken = !!cfg && !token
  async function detect() {
    setBusy('detect')
    const { data } = await api<Res>('/api/alerts/telegram/detect', { method: 'POST', body: JSON.stringify({ botToken: token }) })
    setBusy(null)
    if (!data.ok) return toast.error(data.error || 'Could not reach Telegram')
    setChats(data.chats ?? [])
    if (data.chats?.length === 1) setChat(data.chats[0].id)
    if (!data.chats?.length) toast.info('No messages found yet — send your bot a message (or add it to a group and say hi), then try again.')
  }
  async function save() {
    setBusy('save')
    const { data } = await api<Res>('/api/alerts/telegram', { method: 'POST', body: JSON.stringify({ botToken: token, chatId: chat }) })
    if (!data.ok) { setBusy(null); return toast.error(data.error || 'Could not save') }
    const t = await api<Res>('/api/alerts/test', { method: 'POST', body: JSON.stringify({ channel: 'telegram' }) })
    setBusy(null)
    if (t.data.ok) toast.success(`Connected to @${data.bot} — test message sent`); else toast.warning('Saved, but the test message failed', { description: t.data.error })
    setToken(''); setChats(null); onSaved(); onClose()
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Connect Telegram</DialogTitle><DialogDescription>Kuro sends alerts through your own Telegram bot.</DialogDescription></DialogHeader>
        <ol className="space-y-4 text-sm">
          <li className="space-y-1.5">
            <div><b>1.</b> In Telegram, message <span className="font-mono">@BotFather</span> → <span className="font-mono">/newbot</span>, then paste the token it gives you.</div>
            <Input type="password" autoComplete="off" placeholder={hasToken ? `Saved: ${cfg!.tokenHint} (leave blank to keep)` : '123456789:AAF…'} value={token} onChange={(e) => setToken(e.target.value.trim())} className="font-mono" aria-label="Bot token" />
          </li>
          <li className="space-y-1.5">
            <div><b>2.</b> Open your bot and send it a message (or add it to a group). Then find the chat:</div>
            <div className="flex gap-2">
              <Input placeholder="Chat ID, e.g. 123456789 or -100123…" value={chat} onChange={(e) => setChat(e.target.value.trim())} className="font-mono" aria-label="Chat ID" />
              <Button variant="outline" disabled={(!token && !cfg) || !!busy} onClick={detect}>{busy === 'detect' ? <Loader2 className="animate-spin" /> : null}Detect</Button>
            </div>
            {chats && chats.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {chats.map((c) => <button key={c.id} onClick={() => setChat(c.id)} className={cn('rounded-md border px-2 py-1 text-xs hover:bg-muted', chat === c.id && 'border-primary bg-primary/10')}>{c.name} <span className="text-muted-foreground">· {c.type}</span></button>)}
              </div>
            )}
          </li>
          <li><b>3.</b> Save — a test message is sent right away.</li>
        </ol>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={(!token && !cfg) || !chat || !!busy} onClick={save}>{busy === 'save' ? <Loader2 className="animate-spin" /> : <Send />}Save &amp; test</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function WebhookDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [url, setUrl] = useState(''); const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    const { data } = await api<Res>('/api/alerts/webhook', { method: 'POST', body: JSON.stringify({ url }) })
    if (!data.ok) { setBusy(false); return toast.error(data.error || 'Could not save') }
    const t = await api<Res>('/api/alerts/test', { method: 'POST', body: JSON.stringify({ channel: 'webhook' }) })
    setBusy(false)
    if (t.data.ok) toast.success('Webhook saved — test sent'); else toast.warning('Saved, but the test failed', { description: t.data.error })
    setUrl(''); onSaved(); onClose()
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Add a webhook</DialogTitle><DialogDescription>Kuro POSTs each alert as JSON — <span className="font-mono">{'{ "text": "…", "content": "…" }'}</span> — which Slack, Discord, Mattermost, ntfy-style and most automation tools (Zapier, n8n, Make) accept directly.</DialogDescription></DialogHeader>
        <Input autoFocus type="url" placeholder="https://hooks.slack.com/services/…" value={url} onChange={(e) => setUrl(e.target.value.trim())} className="font-mono" aria-label="Webhook URL" />
        <p className="text-xs text-muted-foreground">The URL is stored on the server only and never shown again in full.</p>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!url || busy} onClick={save}>{busy ? <Loader2 className="animate-spin" /> : <Send />}Save &amp; test</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function NotificationsCard({ config, reload }: { config: NotifyConfig | undefined; reload: () => void }) {
  const [tgOpen, setTgOpen] = useState(false); const [whOpen, setWhOpen] = useState(false); const [busy, setBusy] = useState<string | null>(null)
  async function test(channel: 'telegram' | 'webhook') {
    setBusy('t' + channel)
    const { data } = await api<Res>('/api/alerts/test', { method: 'POST', body: JSON.stringify({ channel }) })
    setBusy(null)
    if (data.ok) toast.success('Test notification sent'); else toast.error(data.error || 'Failed')
  }
  async function disconnect(channel: 'telegram' | 'webhook') {
    if (!confirm(`Disconnect ${channel === 'telegram' ? 'Telegram' : 'the webhook'}? Alerts will no longer be pushed there.`)) return
    setBusy('d' + channel)
    await api('/api/alerts/disconnect', { method: 'POST', body: JSON.stringify({ channel }) }); setBusy(null); reload()
  }
  const tg = config?.telegram, wh = config?.webhook
  const Row = ({ icon: I, title, connected, children, actions }: { icon: typeof Bell; title: string; connected: boolean; children: React.ReactNode; actions: React.ReactNode }) => (
    <div className="flex flex-wrap items-center gap-3 border-b px-5 py-3.5 last:border-0">
      <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><I className="size-4.5" /></div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-sm font-medium">{title}{connected ? <Badge variant="secondary" className="h-5 gap-1 bg-emerald-500/15 text-[11px] text-emerald-500"><CheckCircle2 className="size-3" />Connected</Badge> : <Badge variant="secondary" className="h-5 text-[11px]">Not connected</Badge>}</div>
        <div className="truncate text-xs text-muted-foreground">{children}</div>
      </div>
      <div className="flex gap-1.5">{actions}</div>
    </div>
  )
  return (
    <section>
      <h2 className="mb-3 flex items-center gap-2 text-[15px] font-semibold"><Bell className="size-4 text-muted-foreground" />Notifications</h2>
      <Card className="gap-0 py-0">
        <Row icon={Send} title="Telegram" connected={!!tg?.configured}
          actions={tg ? (<><Button size="sm" variant="outline" disabled={!!busy} onClick={() => test('telegram')}>{busy === 'ttelegram' ? <Loader2 className="animate-spin" /> : <Send />}Test</Button><Button size="sm" variant="outline" onClick={() => setTgOpen(true)}>Edit</Button><Button size="icon-sm" variant="ghost" aria-label="Disconnect Telegram" disabled={!!busy} onClick={() => disconnect('telegram')}><Unplug className="text-red-500" /></Button></>) : <Button size="sm" onClick={() => setTgOpen(true)}>Connect</Button>}>
          {tg ? <>Bot {tg.bot ? <span className="font-mono">@{tg.bot}</span> : <span className="font-mono">{tg.tokenHint}</span>} → chat <span className="font-mono">{tg.chatId || '—'}</span></> : 'Get alerts as Telegram messages from your own bot.'}
        </Row>
        <Row icon={Webhook} title="Webhook" connected={!!wh}
          actions={wh ? (<><Button size="sm" variant="outline" disabled={!!busy} onClick={() => test('webhook')}>{busy === 'twebhook' ? <Loader2 className="animate-spin" /> : <Send />}Test</Button><Button size="sm" variant="outline" onClick={() => setWhOpen(true)}>Change</Button><Button size="icon-sm" variant="ghost" aria-label="Remove webhook" disabled={!!busy} onClick={() => disconnect('webhook')}><Unplug className="text-red-500" /></Button></>) : <Button size="sm" onClick={() => setWhOpen(true)}>Add</Button>}>
          {wh ? <>POST to <span className="font-mono">{wh.host}</span> <span className="font-mono">{wh.hint}</span></> : 'Send alerts to Slack, Discord, n8n, Zapier or any URL.'}
        </Row>
      </Card>
      <p className="mt-2 text-xs text-muted-foreground">Everything is also kept in the in-app feed below. Secrets stay on the server and are never sent back to the browser.</p>
      <TelegramDialog key={String(tgOpen) + (tg?.chatId ?? '')} open={tgOpen} cfg={tg ?? null} onClose={() => setTgOpen(false)} onSaved={reload} />
      <WebhookDialog key={'w' + String(whOpen)} open={whOpen} onClose={() => setWhOpen(false)} onSaved={reload} />
    </section>
  )
}
