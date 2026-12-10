import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'

export function Login({ onSuccess }: { onSuccess: () => void }) {
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="grid min-h-screen place-items-center bg-[radial-gradient(900px_500px_at_50%_-10%,color-mix(in_oklab,var(--primary)_14%,transparent),transparent_70%)] p-5">
      <Card className="w-full max-w-sm">
        <CardContent>
          <form className="space-y-4 p-2" onSubmit={async (e) => {
            e.preventDefault(); setBusy(true); setErr('')
            const { status, data } = await api<{ error?: string }>('/api/login', { method: 'POST', body: JSON.stringify({ password: pw }) })
            setBusy(false)
            if (status === 200) onSuccess(); else setErr(data.error || 'Login failed')
          }}>
            <img src="/kuro.svg" alt="Kuro" className="size-14 rounded-2xl" />
            <div><h1 className="text-2xl font-semibold">Kuro</h1><p className="text-sm text-muted-foreground">Sign in to monitor and manage your services.</p></div>
            <Input id="pw" type="password" autoFocus autoComplete="current-password" placeholder="Password" aria-label="Password" value={pw} onChange={(e) => setPw(e.target.value)} className="h-10" />
            <div className="min-h-5 text-sm text-red-500" role="alert">{err}</div>
            <Button type="submit" className="h-10 w-full" disabled={busy || !pw}>{busy ? 'Signing in…' : 'Sign in'}</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
