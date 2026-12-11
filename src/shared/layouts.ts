// Layouts: several app lists on one server. Each device picks one. Shared
// between the plugin and the webapp; keep this file free of Node and DOM
// imports.
import type { LauncherConfig } from './apps.js'

/** The layout kept in apps.json; it always exists and cannot be deleted. */
export const DEFAULT_LAYOUT = 'default'

export const DEFAULT_LAYOUT_NAME = 'Default'

const LAYOUT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

/** True for ids that are safe to use as a file name. */
export function isLayoutId(id: unknown): id is string {
  return typeof id === 'string' && LAYOUT_ID_RE.test(id)
}

export interface LayoutSummary {
  id: string
  name: string
}

export function layoutName(config: Pick<LauncherConfig, 'name'>, id: string): string {
  return config.name?.trim() || (id === DEFAULT_LAYOUT ? DEFAULT_LAYOUT_NAME : 'Unnamed layout')
}

/** Default first, the others by name. */
export function sortLayouts(list: readonly LayoutSummary[]): LayoutSummary[] {
  return [...list].sort((a, b) => {
    if (a.id === DEFAULT_LAYOUT) return -1
    if (b.id === DEFAULT_LAYOUT) return 1
    return a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  })
}
