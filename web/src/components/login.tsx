import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Eye, EyeOff, Fingerprint, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Kuro } from '@/components/kuro'
import { api } from '@/lib/api'
import { addPasskey, deviceName, deviceUnlockAvailable, passkeysSupported, signInWithPasskey } from '@/lib/passkey'

// Per device: whether we already offered a passkey here, so the question comes up once.
const ASKED = 'vd-passkey-asked'
const asked = () => { try { return !!localStorage.getItem(ASKED) } catch { return true } }
const setAsked = () => { try { localStorage.setItem(ASKED, '1') } catch { /* private window */ } }

export function Login({ onSuccess }: { onSuccess: () => void }) {
  const [step, setStep] = useState<'sign-in' | 'offer'>('sign-in')
  const [asleep, setAsleep] = useState(false)
  return (
    <main className="grid min-h-dvh place-items-center p-4 sm:p-6">
      <div className="grid w-full max-w-sm animate-in overflow-hidden rounded-2xl bg-card shadow-xl ring-1 shadow-black/5 ring-foreground/10 duration-300 fade-in slide-in-from-bottom-2 md:max-w-3xl md:grid-cols-[5fr_6fr]">
        <div className="grid place-items-end justify-center bg-[#f4eee4] px-8 pt-6 max-md:h-40 max-md:pt-4 md:min-h-[30rem]">
          <Kuro asleep={asleep} className="h-34 md:h-auto md:w-60 md:pb-10" />
        </div>
        <div className="flex flex-col justify-center p-6 sm:p-8 md:p-10">
          {step === 'sign-in'
            ? <SignIn onPeek={setAsleep} onDone={onSuccess} onPassword={async () => { setAsleep(false); if (!asked() && (await deviceUnlockAvailable())) setStep('offer'); else onSuccess() }} />
            : <Offer onDone={() => { setAsked(); onSuccess() }} />}
        </div>
      </div>
    </main>
  )
}

const Heading = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="mb-6 space-y-1"><h1 className="text-2xl font-semibold tracking-tight">{title}</h1><p className="text-sm text-muted-foreground">{children}</p></div>
)
const Problem = ({ children }: { children: string }) => <p role="alert" className="text-sm text-red-500 empty:hidden">{children}</p>

function SignIn({ onPeek, onPassword, onDone }: { onPeek: (asleep: boolean) => void; onPassword: () => void; onDone: () => void }) {
  const [passkey, setPasskey] = useState<boolean | null>(() => (passkeysSupported() ? null : false)) // null until we know which way in to show first
  const [pw, setPw] = useState(''); const [show, setShow] = useState(false); const [typing, setTyping] = useState(false)
  const [busy, setBusy] = useState<'passkey' | 'password' | null>(null)
  const [err, setErr] = useState<{ at: 'passkey' | 'password'; text: string } | null>(null)
  const field = useRef<HTMLInputElement>(null); const key = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!passkeysSupported()) return
    api<{ passkey?: boolean }>('/api/login/methods').then(({ data }) => setPasskey(!!data.passkey)).catch(() => setPasskey(false))
  }, [])
  useEffect(() => { if (passkey !== null) (passkey ? key : field).current?.focus() }, [passkey])
  useEffect(() => { onPeek(typing && !show) }, [typing, show, onPeek])

  async function withPasskey() {
    setBusy('passkey'); setErr(null)
    const e = await signInWithPasskey(); setBusy(null)
    if (e) setErr({ at: 'passkey', text: e }); else onDone()
  }
  async function withPassword(e: FormEvent) {
    e.preventDefault(); setBusy('password'); setErr(null)
    try {
      const { status, data } = await api<{ error?: string }>('/api/login', { method: 'POST', body: JSON.stringify({ password: pw }) })
      if (status === 200) return onPassword()
      setErr({ at: 'password', text: data.error || 'Could not sign in' }); field.current?.select()
    } catch { setErr({ at: 'password', text: 'Could not reach the server. Try again.' }) }
    setBusy(null)
  }
  return (
    <div className={passkey === null ? 'invisible' : undefined}>
      <Heading title="Sign in to Kuro"><span className="font-mono text-xs">{location.host}</span></Heading>
      {passkey && (
        <div className="space-y-2">
          <Button ref={key} className="h-11 w-full text-[15px]" disabled={!!busy} onClick={withPasskey}>{busy === 'passkey' ? <Loader2 className="animate-spin" /> : <Fingerprint className="size-5" />}Use a passkey</Button>
          {err?.at === 'passkey' ? <Problem>{err.text}</Problem> : <p className="text-center text-xs text-muted-foreground">Your fingerprint, face or screen lock</p>}
          <div className="flex items-center gap-3 py-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">or</div>
        </div>
      )}
      <form className="space-y-3" onSubmit={withPassword}>
        <input type="text" name="username" autoComplete="username" value="kuro" readOnly hidden />
        <div className="space-y-1.5">
          <label htmlFor="pw" className="block text-sm font-medium">Password</label>
          <div className="relative">
            <Input ref={field} id="pw" type={show ? 'text' : 'password'} autoComplete="current-password" autoCapitalize="none" spellCheck={false} aria-invalid={err?.at === 'password'} value={pw} onChange={(e) => setPw(e.target.value)} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} className="h-11 pr-11" />
            <button type="button" aria-label={show ? 'Hide password' : 'Show password'} onMouseDown={(e) => e.preventDefault()} onClick={() => setShow((v) => !v)} className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">{show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button>
          </div>
        </div>
        {err?.at === 'password' && <Problem>{err.text}</Problem>}
        <Button type="submit" variant={passkey ? 'outline' : 'default'} className="h-11 w-full text-[15px]" disabled={!!busy || !pw}>{busy === 'password' && <Loader2 className="animate-spin" />}Sign in</Button>
      </form>
    </div>
  )
}

/** Shown once per device, right after signing in with the password. */
function Offer({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  async function add() {
    setBusy(true); setErr('')
    const e = await addPasskey(deviceName()); setBusy(false)
    if (e) setErr(e); else onDone()
  }
  return (
    <div className="animate-in duration-300 fade-in">
      <Fingerprint className="mb-4 size-9" strokeWidth={1.5} />
      <Heading title="Skip the password next time">Sign in on this device with your fingerprint, face or screen lock. They never leave the device, and your password keeps working.</Heading>
      <div className="space-y-2">
        <Problem>{err}</Problem>
        <Button autoFocus className="h-11 w-full text-[15px]" disabled={busy} onClick={add}>{busy && <Loader2 className="animate-spin" />}Set up a passkey</Button>
        <Button variant="ghost" className="h-11 w-full" disabled={busy} onClick={onDone}>Not now</Button>
      </div>
      <p className="mt-3 text-center text-xs text-muted-foreground">You can add one later on the Security page.</p>
    </div>
  )
}
