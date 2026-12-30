export interface Health { status: number; ms: number | null }
export interface Service {
  name: string; label: string; group: string; unit: string; state: string; sub: string
  pid: number; mem: number | null; uptime: number | null; restarts: number
  cpu: number | null; muted: boolean; health: Health | null; actions: string[]; deployApp: string | null
  version: { tag: string; ahead: number; sha: string; branch: string } | null
  backup: boolean; port: number | null; domains: { host: string; kind: 'primary' | 'alias'; tls: boolean }[]
}
export interface DomainRow {
  id: string; kind: 'primary' | 'alias'; host: string; service?: string; port?: number; primary?: string; mode?: 'serve' | 'redirect'
  tls: boolean; dns: 'ok' | 'mismatch' | 'none'; ips: string[]
}
export interface SystemInfo {
  hostname: string; uptime: number; cores: number; load: [number, number, number]; cpu: number
  mem: { total: number; available: number; swapTotal: number; swapFree: number }
  disk: { size: number; used: number; avail: number }
  disks: { mount: string; size: number; used: number; avail: number; fs: string }[]
  io: { read: number; write: number }; net: { rx: number; tx: number }
  history: { cpu: number[]; mem: number[]; load: number[]; rx: number[]; tx: number[] }
}
export interface VersionInfo { version: string; tag: string | null; ahead: number; sha: string | null; date: string | null; branch: string | null; dirty: boolean }
export interface DashState { system: SystemInfo; services: Service[]; links: { label: string; url: string }[]; activeJobs?: number; activeAlerts?: number; version?: VersionInfo }

export class AuthError extends Error {}

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  const r = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: { 'X-Vpsdash': '1', 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  })
  const data = (await r.json().catch(() => ({}))) as T
  if (r.status === 401 && !path.startsWith('/api/login')) throw new AuthError('Signed out')
  return { status: r.status, data }
}
