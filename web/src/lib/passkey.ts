import { api } from '@/lib/api'

const enc = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const dec = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

/** Browsers only offer passkeys on HTTPS (or localhost). */
export const passkeysSupported = () => window.isSecureContext && 'PublicKeyCredential' in window
/** Whether this device itself has a fingerprint reader, face unlock or screen lock to use. */
export const deviceUnlockAvailable = async () => passkeysSupported() && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false))

/** A name to recognise this device by later. */
export function deviceName() {
  const ua = navigator.userAgent
  const device = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : ''
  const browser = /Edg/.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /OPR/.test(ua) ? 'Opera' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : ''
  return [device, browser].filter(Boolean).join(' · ') || 'This device'
}

function explain(e: unknown): string {
  const name = (e as Error)?.name
  if (name === 'NotAllowedError' || name === 'AbortError') return 'Cancelled, or no passkey was found on this device.'
  if (name === 'InvalidStateError') return 'This device already has a passkey for Kuro.'
  if (name === 'NotSupportedError') return 'This device cannot create a suitable passkey.'
  return (e as Error)?.message || 'Something went wrong'
}

/** Both return an error to show, or null when it worked. */
export async function signInWithPasskey(): Promise<string | null> {
  try {
    const { status, data: o } = await api<{ challenge: string; rpId: string; error?: string }>('/api/login/passkey/options', { method: 'POST', body: '{}' })
    if (status !== 200) return o.error || 'Could not start'
    const c = (await navigator.credentials.get({ publicKey: { challenge: dec(o.challenge), rpId: o.rpId, userVerification: 'required', timeout: 120000 } })) as PublicKeyCredential | null
    if (!c) return 'No passkey was chosen.'
    const r = c.response as AuthenticatorAssertionResponse
    const { status: st, data } = await api<{ error?: string }>('/api/login/passkey', { method: 'POST', body: JSON.stringify({ id: c.id, clientDataJSON: enc(r.clientDataJSON), authenticatorData: enc(r.authenticatorData), signature: enc(r.signature) }) })
    return st === 200 ? null : data.error || 'Passkey was not accepted'
  } catch (e) { return explain(e) }
}

export async function addPasskey(name: string): Promise<string | null> {
  try {
    const { status, data: o } = await api<{ challenge: string; rpId: string; userId: string; algs: number[]; exclude: string[]; error?: string }>('/api/passkeys/options', { method: 'POST', body: '{}' })
    if (status !== 200) return o.error || 'Could not start'
    const c = (await navigator.credentials.create({ publicKey: {
      challenge: dec(o.challenge), rp: { id: o.rpId, name: 'Kuro' }, user: { id: dec(o.userId), name: `Kuro on ${o.rpId}`, displayName: 'Kuro' },
      pubKeyCredParams: o.algs.map((alg) => ({ type: 'public-key' as const, alg })), excludeCredentials: o.exclude.map((id) => ({ type: 'public-key' as const, id: dec(id) })),
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' }, attestation: 'none', timeout: 120000,
    } })) as PublicKeyCredential | null
    if (!c) return 'No passkey was created.'
    const r = c.response as AuthenticatorAttestationResponse; const key = r.getPublicKey()
    if (!key) return 'This device cannot create a suitable passkey.'
    const { status: st, data } = await api<{ error?: string }>('/api/passkeys', { method: 'POST', body: JSON.stringify({ id: c.id, name, alg: r.getPublicKeyAlgorithm(), publicKey: enc(key), clientDataJSON: enc(r.clientDataJSON), authenticatorData: enc(r.getAuthenticatorData()) }) })
    return st === 200 ? null : data.error || 'Could not save the passkey'
  } catch (e) { return explain(e) }
}
