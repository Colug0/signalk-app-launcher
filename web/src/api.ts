import type { LauncherConfig } from '../../src/shared/apps'
import type { LayoutSummary } from '../../src/shared/layouts'

export const PLUGIN_API = '/plugins/signalk-app-launcher'
export const MANIFEST_URL = `${PLUGIN_API}/manifest.webmanifest`
export const SELF = 'signalk-app-launcher'
export const LOGIN_URL = '/admin/#/login'

/** The fields of a webapp's package.json that /skServer/webapps returns. */
export interface InstalledWebapp {
  name: string
  description?: string
  keywords?: string[]
  signalk?: { displayName?: string; appIcon?: string }
}

export interface LoginStatus {
  status?: 'loggedIn' | 'notLoggedIn'
  authenticationRequired?: boolean
  readOnlyAccess?: boolean
  userLevel?: string
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

/** The layout was saved elsewhere in the meantime; `current` is what the server has. */
export class ConflictError extends HttpError {
  constructor(readonly current: LauncherConfig) {
    super(409, 'The layout was changed on another device.')
  }
}

async function errorFrom(res: Response, url: string): Promise<HttpError> {
  let detail = ''
  let body: { error?: unknown; current?: unknown } = {}
  try {
    body = (await res.json()) as typeof body
    if (typeof body.error === 'string') detail = body.error
  } catch {
    // not JSON
  }
  if (res.status === 409 && typeof body.current === 'object' && body.current !== null) {
    return new ConflictError(body.current as LauncherConfig)
  }
  return new HttpError(res.status, detail || `${url}: HTTP ${res.status}`)
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
  if (!res.ok) throw await errorFrom(res, url)
  return (await res.json()) as T
}

async function send<T>(method: string, url: string, body?: unknown, keepalive = false): Promise<T | undefined> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    keepalive,
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  })
  if (!res.ok) throw await errorFrom(res, url)
  return res.status === 204 ? undefined : ((await res.json()) as T)
}

const layoutUrl = (id: string): string => `${PLUGIN_API}/layouts/${encodeURIComponent(id)}`

export async function listLayouts(): Promise<LayoutSummary[]> {
  const body = await getJson<{ layouts?: LayoutSummary[] }>(`${PLUGIN_API}/layouts`)
  return Array.isArray(body.layouts) ? body.layouts : []
}

export const loadLayout = (id: string): Promise<LauncherConfig> => getJson<LauncherConfig>(layoutUrl(id))

/**
 * Stores a layout. With `rev` set the server refuses (ConflictError) when
 * the layout was saved elsewhere since. keepalive lets the save finish while
 * the page goes away.
 */
export async function saveLayout(id: string, config: LauncherConfig, keepalive = false): Promise<LauncherConfig> {
  return (await send<LauncherConfig>('PUT', layoutUrl(id), config, keepalive))!
}

/** A new empty layout, or a copy of `from`. */
export async function createLayout(name: string, from?: string): Promise<{ id: string; config: LauncherConfig }> {
  return (await send<{ id: string; config: LauncherConfig }>('POST', `${PLUGIN_API}/layouts`, { name, from }))!
}

export async function deleteLayout(id: string): Promise<void> {
  await send('DELETE', layoutUrl(id))
}

/** Installed webapps; an empty list when the server does not let us read it. */
export async function loadWebapps(): Promise<InstalledWebapp[]> {
  try {
    const list = await getJson<unknown>('/skServer/webapps')
    return Array.isArray(list)
      ? (list as InstalledWebapp[]).filter((w) => typeof w?.name === 'string')
      : []
  } catch {
    return []
  }
}

/** The vessel name from the data model; undefined when not set or not readable. */
export async function loadVesselName(): Promise<string | undefined> {
  try {
    const raw = await getJson<unknown>('/signalk/v1/api/vessels/self/name')
    const value = typeof raw === 'object' && raw !== null && 'value' in raw ? (raw as { value: unknown }).value : raw
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
  } catch {
    return undefined
  }
}

export async function loadLoginStatus(): Promise<LoginStatus> {
  try {
    return await getJson<LoginStatus>('/skServer/loginStatus')
  } catch {
    return {}
  }
}

/** Admins may edit; with security off the server lets everyone. */
export function canEdit(status: LoginStatus): boolean {
  return status.authenticationRequired === false || status.userLevel === 'admin'
}

export function webappTitle(webapp: InstalledWebapp): string {
  return webapp.signalk?.displayName?.trim() || webapp.name.replace(/^@[^/]+\//, '')
}

/** URL of a webapp's icon, resolved against its served root like the admin UI. */
export function webappIconUrl(webapp: InstalledWebapp): string | undefined {
  const icon = webapp.signalk?.appIcon
  if (!icon) return undefined
  if (/^https?:\/\//.test(icon)) return icon
  return `/${webapp.name}/${icon.replace(/^\.?\//, '')}`
}
