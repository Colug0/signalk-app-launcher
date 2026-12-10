// Shared between the plugin (validation before saving) and the webapp
// (rendering). Keep this file free of Node and DOM imports.

/**
 * same: replace the launcher; new: a fresh tab each time; reuse: one tab per
 * app that is brought back instead of reloaded.
 */
export type OpenTarget = 'same' | 'new' | 'reuse'

const TARGETS: readonly OpenTarget[] = ['same', 'new', 'reuse']

interface AppBase {
  id: string
  name: string
  target: OpenTarget
  /** Absolute URL or a path on the Signal K server; optional. */
  iconUrl?: string
  /** CSS colour for the initials tile when there is no icon. */
  color?: string
}

/** A webapp installed on the Signal K server, served at /<packageName>/. */
export interface SignalKApp extends AppBase {
  kind: 'signalk'
  webapp: string
}

/**
 * Anything else reachable from the browser. `url` is one of:
 * - an absolute http(s) URL,
 * - a path on the Signal K server ("/grafana/"),
 * - a URL with the placeholder {host}, replaced by the host name the page was
 *   opened with ("http://{host}:3000/"), so the same entry works by name and
 *   by IP address.
 */
export interface ExternalApp extends AppBase {
  kind: 'external'
  url: string
}

export type LauncherApp = SignalKApp | ExternalApp

/**
 * Starts a framed group of tiles: the apps after it, up to the next group,
 * are drawn inside one frame. Apps before the first group have no frame.
 */
export interface GroupEntry {
  kind: 'group'
  id: string
  /** Shown above the frame; without it the frame stands alone. */
  name?: string
}

/** One line of the list: an app or the start of a group. */
export type LauncherEntry = LauncherApp | GroupEntry

export interface LauncherConfig {
  version: 1
  /** Name of the layout in the settings; unset means "Default". */
  name?: string
  /** Name for the home screen and page title; empty means the vessel name. */
  title?: string
  /**
   * Counts the saves of this layout. Sent back on save, it must match the
   * stored one, so a save from an outdated copy is refused.
   */
  rev?: number
  /** Apps and group starts, in display order. */
  apps: LauncherEntry[]
}

export function isApp(entry: LauncherEntry): entry is LauncherApp {
  return entry.kind !== 'group'
}

/** A block of tiles on the start page; `group` is unset for the apps before the first group. */
export interface Section {
  group?: GroupEntry
  apps: LauncherApp[]
}

/** Splits the list into blocks at each group start. Empty blocks are kept. */
export function sections(entries: readonly LauncherEntry[]): Section[] {
  const result: Section[] = []
  let current: Section | undefined
  for (const entry of entries) {
    if (entry.kind === 'group') {
      current = { group: entry, apps: [] }
      result.push(current)
    } else {
      if (!current) {
        current = { apps: [] }
        result.push(current)
      }
      current.apps.push(entry)
    }
  }
  return result
}

export const EMPTY_CONFIG: LauncherConfig = { version: 1, apps: [] }

export const DEFAULT_TITLE = 'Apps'

export const LIMITS = {
  apps: 100,
  id: 64,
  name: 60,
  title: 40,
  layoutName: 40,
  layouts: 50,
  url: 2048,
  color: 32
} as const

export class ValidationError extends Error {}

const ID_RE = /^[A-Za-z0-9_-]+$/
// npm package names, scoped or not.
const WEBAPP_RE = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/
// Hex, rgb()/hsl() or a CSS colour keyword; nothing that could escape a style.
const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla)\([0-9.,%\s]+\)|[a-zA-Z]+)$/

function str(value: unknown, field: string, max: number, index: number): string {
  if (typeof value !== 'string') {
    throw new ValidationError(`apps[${index}].${field} must be a string`)
  }
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    throw new ValidationError(`apps[${index}].${field} must not be empty`)
  }
  if (trimmed.length > max) {
    throw new ValidationError(`apps[${index}].${field} is longer than ${max} characters`)
  }
  return trimmed
}

function optStr(value: unknown, field: string, max: number, index: number): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  return str(value, field, max, index)
}

/** True for URLs the launcher may open: http(s), a server path, or {host}. */
export function isAllowedUrl(url: string): boolean {
  if (url.startsWith('//')) return false
  if (url.startsWith('/')) return true
  const probe = url.replaceAll('{host}', 'host.invalid')
  try {
    const parsed = new URL(probe)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** Checks untrusted input and returns a normalised config, or throws. */
export function validateConfig(input: unknown): LauncherConfig {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ValidationError('config must be an object')
  }
  const apps = (input as { apps?: unknown }).apps
  if (!Array.isArray(apps)) {
    throw new ValidationError('apps must be an array')
  }
  if (apps.length > LIMITS.apps) {
    throw new ValidationError(`at most ${LIMITS.apps} apps and groups are allowed`)
  }

  const seen = new Set<string>()
  const result: LauncherEntry[] = apps.map((raw: unknown, i): LauncherEntry => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new ValidationError(`apps[${i}] must be an object`)
    }
    const app = raw as Record<string, unknown>

    const id = str(app.id, 'id', LIMITS.id, i)
    if (!ID_RE.test(id)) {
      throw new ValidationError(`apps[${i}].id may only contain letters, digits, - and _`)
    }
    if (seen.has(id)) throw new ValidationError(`apps[${i}].id "${id}" is used twice`)
    seen.add(id)

    if (app.kind === 'group') {
      // A blank title means a frame without one.
      const rawName = typeof app.name === 'string' && app.name.trim() === '' ? undefined : app.name
      const name = optStr(rawName, 'name', LIMITS.name, i)
      return { kind: 'group', id, ...(name !== undefined && { name }) }
    }

    const name = str(app.name, 'name', LIMITS.name, i)
    const target: OpenTarget = TARGETS.includes(app.target as OpenTarget) ? (app.target as OpenTarget) : 'same'

    const iconUrl = optStr(app.iconUrl, 'iconUrl', LIMITS.url, i)
    if (iconUrl !== undefined && !isAllowedUrl(iconUrl)) {
      throw new ValidationError(`apps[${i}].iconUrl must be http(s) or a server path`)
    }
    const color = optStr(app.color, 'color', LIMITS.color, i)
    if (color !== undefined && !COLOR_RE.test(color)) {
      throw new ValidationError(`apps[${i}].color is not a CSS colour`)
    }
    const base = {
      id,
      name,
      target,
      ...(iconUrl !== undefined && { iconUrl }),
      ...(color !== undefined && { color })
    }

    if (app.kind === 'signalk') {
      const webapp = str(app.webapp, 'webapp', 214, i)
      if (!WEBAPP_RE.test(webapp)) {
        throw new ValidationError(`apps[${i}].webapp is not a package name`)
      }
      return { ...base, kind: 'signalk', webapp }
    }
    if (app.kind === 'external') {
      const url = str(app.url, 'url', LIMITS.url, i)
      if (!isAllowedUrl(url)) {
        throw new ValidationError(`apps[${i}].url must be http(s), a server path or use {host}`)
      }
      return { ...base, kind: 'external', url }
    }
    throw new ValidationError(`apps[${i}].kind must be "signalk", "external" or "group"`)
  })

  const rawTitle = (input as { title?: unknown }).title
  let title: string | undefined
  if (rawTitle !== undefined && rawTitle !== null) {
    if (typeof rawTitle !== 'string') throw new ValidationError('title must be a string')
    title = rawTitle.trim()
    if (title.length > LIMITS.title) {
      throw new ValidationError(`title is longer than ${LIMITS.title} characters`)
    }
  }

  const name = validateLayoutName((input as { name?: unknown }).name)

  const rawRev = (input as { rev?: unknown }).rev
  if (rawRev !== undefined && rawRev !== null && !(Number.isSafeInteger(rawRev) && (rawRev as number) >= 0)) {
    throw new ValidationError('rev must be a whole number')
  }
  const rev = typeof rawRev === 'number' ? rawRev : undefined

  return {
    version: 1,
    ...(name && { name }),
    ...(title && { title }),
    ...(rev !== undefined && { rev }),
    apps: result
  }
}

/** Checks a layout name; blank means none. */
export function validateLayoutName(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'string') throw new ValidationError('name must be a string')
  const name = raw.trim()
  if (name.length > LIMITS.layoutName) {
    throw new ValidationError(`name is longer than ${LIMITS.layoutName} characters`)
  }
  return name || undefined
}

/** The name to show: the configured title, else the vessel name, else "Apps". */
export function effectiveTitle(config: Pick<LauncherConfig, 'title'>, vesselName: string | undefined): string {
  return config.title?.trim() || vesselName?.trim() || DEFAULT_TITLE
}

/** Window name for apps opened with target "reuse". */
export function windowName(app: Pick<LauncherApp, 'id'>): string {
  return `signalk-app-${app.id}`
}

/** The URL to open for an app, given the location the launcher runs at. */
export function resolveAppUrl(app: LauncherApp, location: { hostname: string; origin: string }): string {
  if (app.kind === 'signalk') {
    return `${location.origin}/${app.webapp}/`
  }
  if (app.url.startsWith('/')) return `${location.origin}${app.url}`
  // An IPv6 literal needs brackets inside a URL.
  const host = location.hostname.includes(':') && !location.hostname.startsWith('[')
    ? `[${location.hostname}]`
    : location.hostname
  return app.url.replaceAll('{host}', host)
}

/** Up to two letters for the fallback tile, e.g. "Home Assistant" → "HA". */
export function initials(name: string): string {
  // Drop an npm scope and split on anything that is not a letter or digit.
  const words = name
    .trim()
    .replace(/^@[^/]+\//, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return Array.from(words[0]!).slice(0, 2).join('').toUpperCase()
  return (Array.from(words[0]!)[0]! + Array.from(words[1]!)[0]!).toUpperCase()
}
