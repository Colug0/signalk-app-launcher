import './style.css'
import { effectiveTitle, isApp, sections, type LauncherConfig } from '../../src/shared/apps'
import { DEFAULT_LAYOUT, layoutName } from '../../src/shared/layouts'
import {
  canEdit,
  HttpError,
  loadLayout,
  loadLoginStatus,
  loadVesselName,
  loadWebapps,
  LOGIN_URL,
  MANIFEST_URL,
  type InstalledWebapp
} from './api'
import { chosenLayout, storeLayout } from './device'
import { button, el } from './dom'
import { createEditor, type Editor } from './edit'
import { createSettings, type Settings } from './settings'
import { tile, type WebappIndex } from './tiles'

const root = document.getElementById('app')!
const EDIT_HASH = '#edit'
const SETTINGS_HASH = '#layouts'

let layoutId = DEFAULT_LAYOUT
let config: LauncherConfig | undefined
let webapps: InstalledWebapp[] = []
let editable = false
let editor: Editor | undefined
let settings: Settings | undefined
let vessel: string | undefined
/** One-time hint above the tiles, e.g. after the device's layout was deleted. */
let notice: string | undefined

/** Page title, the name iOS proposes for the home screen, and the manifest of this layout. */
function applyTitle(): void {
  if (!config) return
  const title = effectiveTitle(config, vessel)
  document.title = title
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', title)
  const manifest = layoutId === DEFAULT_LAYOUT ? MANIFEST_URL : `${MANIFEST_URL}?layout=${encodeURIComponent(layoutId)}`
  document.querySelector('link[rel="manifest"]')?.setAttribute('href', manifest)
}

/** Keeps ?layout= in the address in step with the device's layout, so a home screen install opens it. */
function applyLayoutToUrl(): void {
  const params = new URLSearchParams(location.search)
  if (layoutId === DEFAULT_LAYOUT) params.delete('layout')
  else params.set('layout', layoutId)
  const search = params.toString()
  history.replaceState(history.state, '', `${location.pathname}${search ? `?${search}` : ''}${location.hash}`)
}

function message(text: string, ...detail: Node[]): HTMLElement {
  return el('section', { className: 'message' }, el('p', { textContent: text }), ...detail.map((d) => el('p', { className: 'detail' }, d)))
}

function open(hash: string): void {
  // pushState fires no hashchange; the marker lets leaving go back.
  history.pushState({ fromTiles: true }, '', hash)
  route()
}

function footer(): HTMLElement {
  const layoutLabel = layoutId === DEFAULT_LAYOUT || !config ? 'Layouts' : `Layout: ${layoutName(config, layoutId)}`
  return el(
    'footer',
    { className: 'foot' },
    button(layoutLabel, () => open(SETTINGS_HASH), 'btn quiet'),
    editable
      ? button('Edit', () => open(EDIT_HASH), 'btn quiet')
      : el('a', { className: 'btn quiet', href: LOGIN_URL, textContent: 'Log in to edit' })
  )
}

function showTiles(): void {
  editor = undefined
  settings = undefined
  if (!config) return
  const index = new Map(webapps.map((w) => [w.name, w]))
  const body = config.apps.some(isApp)
    ? tileSections(config, index)
    : message('No apps yet.', document.createTextNode(editable ? 'Tap Edit to add some.' : 'An administrator can add apps.'))
  const hint = notice ? el('p', { className: 'status error notice', role: 'status', textContent: notice }) : null
  notice = undefined
  // Going back may land on an entry from before the layout was switched.
  applyLayoutToUrl()
  root.replaceChildren(...[hint, body, footer()].filter((n): n is HTMLElement => n !== null))
}

/** Apps before the first group stand alone; each group gets a frame. Empty groups are left out. */
function tileSections(cfg: LauncherConfig, index: WebappIndex): HTMLElement {
  const blocks = sections(cfg.apps)
    .filter((s) => s.apps.length > 0)
    .map((s) => {
      const grid = el('ul', { className: 'grid' }, ...s.apps.map((app) => tile(app, index)))
      if (!s.group) return grid
      const heading = s.group.name ? el('h2', { className: 'group-title', textContent: s.group.name }) : null
      const frame = el('section', { className: 'group' }, heading, grid)
      if (s.group.name) frame.setAttribute('aria-label', s.group.name)
      return frame
    })
  return el('div', { className: 'sections' }, ...blocks)
}

function showEditor(): void {
  if (!config) return
  if (!editable) {
    clearHash()
    showTiles()
    return
  }
  settings = undefined
  editor = createEditor({
    layoutId,
    config,
    webapps,
    vesselName: vessel,
    onSaved: (stored) => {
      config = stored
      applyTitle()
    },
    onClose: () => {
      editor = undefined
      leave()
    }
  })
  root.replaceChildren(editor.element)
}

function showSettings(): void {
  editor = undefined
  settings = createSettings({
    current: layoutId,
    editable,
    onSelect: (id) => {
      switchLayout(id).catch((error: unknown) => {
        notice = `Could not load the layout: ${String(error)}`
      })
    },
    onClose: () => {
      settings = undefined
      leave()
    }
  })
  root.replaceChildren(settings.element)
}

/** Shows another layout on this device and remembers the choice. */
async function switchLayout(id: string): Promise<void> {
  storeLayout(id)
  layoutId = id
  applyLayoutToUrl()
  await reload()
}

/**
 * Fetches the device's layout again. A deleted layout falls back to Default.
 * Returns false when the server could not be read.
 */
async function reload(): Promise<boolean> {
  try {
    config = await loadLayout(layoutId)
  } catch (error) {
    if (error instanceof HttpError && error.status === 404 && layoutId !== DEFAULT_LAYOUT) {
      notice = 'The layout chosen for this device no longer exists. Showing Default.'
      storeLayout(DEFAULT_LAYOUT)
      layoutId = DEFAULT_LAYOUT
      applyLayoutToUrl()
      return reload()
    }
    throw error
  }
  applyTitle()
  return true
}

// Dropping the hash with location.replace would reload the page.
function clearHash(): void {
  history.replaceState(null, '', location.pathname + location.search)
}

function leave(): void {
  // Going back keeps the history clean when we came from the tile view;
  // the hashchange that follows shows the tiles.
  if ((history.state as { fromTiles?: boolean } | null)?.fromTiles) {
    history.back()
  } else {
    clearHash()
    showTiles()
  }
}

function route(): void {
  if (location.hash === EDIT_HASH) {
    if (!editor) showEditor()
    return
  }
  if (editor) {
    // Leaving the editor by Back: save what is pending, then show the tiles.
    const leaving = editor
    editor = undefined
    void leaving.flush().finally(() => {
      if (!editor && !settings) showTiles()
    })
  }
  if (location.hash === SETTINGS_HASH) {
    if (!settings) showSettings()
  } else {
    showTiles()
  }
}

/**
 * A phone keeps the page in the background; bringing it back is the usual
 * "opening". Then fetch the layout again, so changes from other devices show.
 */
async function onVisible(): Promise<void> {
  if (document.querySelector('dialog[open]')) return
  if (editor) return // the editor's own saves detect changes from elsewhere
  if (settings) {
    await settings.refresh()
    return
  }
  const before = JSON.stringify(config)
  try {
    await reload()
  } catch {
    return // keep showing what we have
  }
  if (!editor && !settings && (JSON.stringify(config) !== before || notice)) showTiles()
}

function onHidden(): void {
  // Pending edits must not be lost when the phone switches apps.
  void editor?.flush(true)
}

async function main(): Promise<void> {
  root.replaceChildren(message('Loading…'))
  const statusPromise = loadLoginStatus()
  const webappsPromise = loadWebapps()
  const vesselPromise = loadVesselName()
  layoutId = chosenLayout()
  // A fresh device opened with ?layout= keeps it from now on.
  if (layoutId !== DEFAULT_LAYOUT) storeLayout(layoutId)
  try {
    await reload()
  } catch (error) {
    if (error instanceof HttpError && (error.status === 401 || error.status === 403)) {
      root.replaceChildren(
        message(
          'This server needs a login to show the app list.',
          el(
            'span',
            {},
            'Enable "Allow Readonly Access" in the Signal K security settings, or ',
            el('a', { href: LOGIN_URL, textContent: 'log in' }),
            '.'
          )
        )
      )
    } else {
      root.replaceChildren(message('Could not load the app list.', document.createTextNode(String(error))))
    }
    return
  }
  applyLayoutToUrl()
  // The name only changes the title; it must not hold up the page.
  void vesselPromise.then((name) => {
    vessel = name
    applyTitle()
  })
  editable = canEdit(await statusPromise)
  webapps = await webappsPromise

  // popstate covers back/forward between entries made with pushState, which
  // fire no hashchange; hashchange covers a hash typed into the address bar.
  window.addEventListener('popstate', route)
  window.addEventListener('hashchange', route)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void onVisible()
    else onHidden()
  })
  // Restored from the back/forward cache (e.g. Back from an app opened in the same tab).
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) void onVisible()
  })
  route()
}

void main()
