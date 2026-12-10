import {
  DEFAULT_TITLE,
  LIMITS,
  validateConfig,
  ValidationError,
  type GroupEntry,
  type LauncherApp,
  type LauncherConfig,
  type LauncherEntry
} from '../../src/shared/apps'
import { move, removeAt, sameApps, suggestions, upsert } from '../../src/shared/edit'
import { layoutName } from '../../src/shared/layouts'
import { ConflictError, HttpError, LOGIN_URL, saveLayout, SELF, webappTitle, type InstalledWebapp } from './api'
import { button, el, newId, openDialog } from './dom'
import { badge, type WebappIndex } from './tiles'

export interface EditorContext {
  layoutId: string
  config: LauncherConfig
  webapps: InstalledWebapp[]
  /** Shown as the default when no title is set. */
  vesselName: string | undefined
  /** Called after each successful save with what the server stored. */
  onSaved: (config: LauncherConfig) => void
  onClose: () => void
}

export interface Editor {
  element: HTMLElement
  /** Saves pending changes now; resolves once nothing is left to save or saving failed. */
  flush: (keepalive?: boolean) => Promise<void>
  /** True while there are changes the server does not have. */
  isDirty: () => boolean
  /** True once after a save was refused because another device saved first. */
  takeConflict: () => boolean
}

/** Pause after the last change before saving, so a burst of taps is one save. */
const SAVE_DELAY_MS = 800

export function describeError(error: unknown): Node {
  if (error instanceof HttpError && (error.status === 401 || error.status === 403)) {
    return el(
      'span',
      {},
      'Only an administrator can change this. ',
      el('a', { href: LOGIN_URL, textContent: 'Log in' })
    )
  }
  return document.createTextNode(error instanceof Error ? error.message : String(error))
}

function subtitle(app: LauncherApp): string {
  return app.kind === 'signalk' ? `Signal K · ${app.webapp}` : app.url
}

export function createEditor(ctx: EditorContext): Editor {
  /** What the server has; changes are compared against it. */
  let stored = ctx.config
  let apps: LauncherEntry[] = [...stored.apps]
  let timer: ReturnType<typeof setTimeout> | undefined
  let saving: Promise<void> | undefined
  let failed = false
  /** Set when another device's version replaced ours; the editor then stays open to say so. */
  let conflict = false
  const index: WebappIndex = new Map(ctx.webapps.map((w) => [w.name, w]))

  const status = el('p', { className: 'status', role: 'status' })
  const titleInput = el('input', {
    className: 'field',
    value: stored.title ?? '',
    maxLength: LIMITS.title,
    placeholder: ctx.vesselName ?? DEFAULT_TITLE
  })
  titleInput.addEventListener('input', () => changed())
  const isDirty = (): boolean => !sameApps(apps, stored.apps) || titleInput.value.trim() !== (stored.title ?? '')
  const list = el('ol', { className: 'edit-list' })
  const heading = el('h1', { textContent: `Edit ${layoutName(stored, ctx.layoutId)}` })
  const element = el(
    'section',
    { className: 'editor' },
    el('header', { className: 'bar' }, el('span'), heading, button('Done', () => void done(), 'btn primary')),
    status,
    el(
      'label',
      { className: 'form-row title-row' },
      el('span', { textContent: 'Name' }),
      titleInput,
      el('small', {
        textContent: ctx.vesselName
          ? `Page title and home screen name. Empty uses the vessel name "${ctx.vesselName}".`
          : `Page title and home screen name. Empty uses the vessel name, or "${DEFAULT_TITLE}" when there is none.`
      })
    ),
    list,
    el(
      'div',
      { className: 'add' },
      button('+ Signal K app', () => pickWebapp(), 'btn'),
      button('+ Other app', () => editApp(undefined), 'btn'),
      button('+ Group', () => editGroup(undefined), 'btn')
    ),
    el('p', { className: 'sub hint', textContent: 'Changes are saved automatically.' })
  )

  const setStatus = (content: Node | string, error = false): void => {
    status.replaceChildren(content)
    status.classList.toggle('error', error)
  }

  function render(): void {
    if (apps.length === 0) {
      list.replaceChildren(el('li', { className: 'empty', textContent: 'No apps on the list.' }))
      return
    }
    let inGroup = false
    list.replaceChildren(
      ...apps.map((entry, i) => {
        if (entry.kind === 'group') inGroup = true
        const label = entry.kind === 'group' ? groupLabel(entry) : entry.name
        const controls = el(
          'span',
          { className: 'controls' },
          withDisabled(button('↑', () => update(move(apps, i, -1)), 'icon-btn', `Move ${label} up`), i === 0),
          withDisabled(
            button('↓', () => update(move(apps, i, 1)), 'icon-btn', `Move ${label} down`),
            i === apps.length - 1
          ),
          button('✎', () => (entry.kind === 'group' ? editGroup(entry) : editApp(entry)), 'icon-btn', `Edit ${label}`),
          button('✕', () => update(removeAt(apps, i)), 'icon-btn danger', `Remove ${label}`)
        )
        if (entry.kind === 'group') {
          return el(
            'li',
            { className: 'row group-row' },
            el(
              'span',
              { className: 'label' },
              el('span', { className: 'title', textContent: label }),
              el('span', { className: 'sub', textContent: 'Group · frames the apps below it' })
            ),
            controls
          )
        }
        return el(
          'li',
          { className: inGroup ? 'row in-group' : 'row' },
          badge(entry, index, 'badge small'),
          el(
            'span',
            { className: 'label' },
            el('span', { className: 'title', textContent: entry.name }),
            el('span', { className: 'sub', textContent: subtitle(entry) })
          ),
          controls
        )
      })
    )
  }

  function groupLabel(group: GroupEntry): string {
    return group.name ?? 'Group without title'
  }

  function withDisabled(b: HTMLButtonElement, disabled: boolean): HTMLButtonElement {
    b.disabled = disabled
    return b
  }

  function update(next: LauncherEntry[]): void {
    apps = next
    render()
    changed()
  }

  /** Something changed: save after a short pause. */
  function changed(): void {
    clearTimeout(timer)
    timer = undefined
    if (!isDirty()) {
      if (!saving && !failed) setStatus('Saved')
      return
    }
    if (!saving) setStatus('Unsaved changes…')
    timer = setTimeout(() => void flush(), SAVE_DELAY_MS)
  }

  async function flush(keepalive = false): Promise<void> {
    clearTimeout(timer)
    timer = undefined
    // One save at a time; changes made meanwhile go in the next round.
    while (saving) await saving
    if (!isDirty()) return
    saving = save(keepalive)
    try {
      await saving
    } finally {
      saving = undefined
    }
    if (!failed && isDirty()) await flush(keepalive)
  }

  async function save(keepalive: boolean): Promise<void> {
    setStatus('Saving…')
    const config: LauncherConfig = {
      version: 1,
      ...(stored.name && { name: stored.name }),
      title: titleInput.value.trim(),
      rev: stored.rev ?? 0,
      apps
    }
    const sentApps = apps
    const sentTitle = titleInput.value
    try {
      stored = await saveLayout(ctx.layoutId, config, keepalive)
      // Nothing changed while saving: take the server's normalised copy, so
      // "unsaved" never hinges on key order. (The title is compared trimmed.)
      if (apps === sentApps && titleInput.value === sentTitle) apps = [...stored.apps]
      failed = false
      setStatus('Saved')
      ctx.onSaved(stored)
    } catch (error) {
      failed = true
      if (error instanceof ConflictError) {
        // Another device saved first: show its version, drop ours.
        stored = error.current
        apps = [...stored.apps]
        titleInput.value = stored.title ?? ''
        heading.textContent = `Edit ${layoutName(stored, ctx.layoutId)}`
        render()
        ctx.onSaved(stored)
        failed = false
        conflict = true
        setStatus('This layout was changed on another device. You now see that version; your last change was not saved.', true)
      } else {
        setStatus(describeError(error), true)
      }
    }
  }

  function takeConflict(): boolean {
    const was = conflict
    conflict = false
    return was
  }

  async function done(): Promise<void> {
    await flush()
    // Another device's version came in: stay, so its notice can be read. Done again leaves.
    if (takeConflict()) return
    if (isDirty() && !confirm('Your last changes could not be saved. Leave anyway?')) return
    ctx.onClose()
  }

  function pickWebapp(): void {
    const available = suggestions(ctx.webapps, apps, SELF).sort((a, b) =>
      webappTitle(a).localeCompare(webappTitle(b))
    )
    const search = el('input', { type: 'search', placeholder: 'Search', className: 'field' })
    const results = el('ul', { className: 'pick-list' })
    const close = button('Close', () => dialog.close(), 'btn')

    const show = (): void => {
      const q = search.value.trim().toLowerCase()
      const hits = available.filter(
        (w) => !q || webappTitle(w).toLowerCase().includes(q) || w.name.toLowerCase().includes(q)
      )
      if (ctx.webapps.length === 0) {
        results.replaceChildren(
          el('li', { className: 'empty', textContent: 'Could not read the installed webapps from the server.' })
        )
        return
      }
      if (hits.length === 0) {
        results.replaceChildren(
          el('li', {
            className: 'empty',
            textContent: available.length === 0 ? 'All installed webapps are on the list.' : 'No match.'
          })
        )
        return
      }
      results.replaceChildren(
        ...hits.flatMap((w) => {
          // Through validateConfig, so the entry looks exactly like the server's copy.
          // A long title is cut to fit; a webapp that still does not pass is left out.
          let app: LauncherApp
          try {
            app = validateConfig({
              apps: [{ id: newId(), kind: 'signalk', name: webappTitle(w).slice(0, LIMITS.name), webapp: w.name, target: 'same' }]
            }).apps[0] as LauncherApp
          } catch {
            return []
          }
          const pick = el(
            'button',
            { type: 'button', className: 'pick' },
            badge(app, index, 'badge small'),
            el(
              'span',
              { className: 'label' },
              el('span', { className: 'title', textContent: app.name }),
              el('span', { className: 'sub', textContent: w.description || w.name })
            )
          )
          pick.addEventListener('click', () => {
            update([...apps, app])
            dialog.close()
          })
          return [el('li', {}, pick)]
        })
      )
    }

    search.addEventListener('input', show)
    const dialog = openDialog('Add a Signal K app', search, results, el('div', { className: 'actions' }, close))
    show()
  }

  function editApp(existing: LauncherApp | undefined): void {
    const isNew = existing === undefined
    const kind = existing?.kind ?? 'external'
    const name = el('input', { className: 'field', value: existing?.name ?? '', required: true, maxLength: 60 })
    const url = el('input', {
      className: 'field',
      type: 'text',
      inputMode: 'url',
      value: existing?.kind === 'external' ? existing.url : '',
      placeholder: 'http://{host}:3001/',
      autocapitalize: 'off',
      spellcheck: false
    })
    const target = el(
      'select',
      { className: 'field' },
      el('option', { value: 'same', textContent: 'Same tab' }),
      el('option', { value: 'new', textContent: 'New tab' }),
      el('option', { value: 'reuse', textContent: 'Own tab, kept open' })
    )
    target.value = existing?.target ?? 'same'
    const iconUrl = el('input', {
      className: 'field',
      type: 'text',
      inputMode: 'url',
      value: existing?.iconUrl ?? '',
      placeholder: 'optional',
      autocapitalize: 'off',
      spellcheck: false
    })
    const ownColor = el('input', { type: 'checkbox', checked: existing?.color !== undefined })
    const color = el('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(existing?.color ?? '') ? existing!.color! : '#1f6fb2' })
    const error = el('p', { className: 'status error', role: 'alert' })

    const field = (label: string, input: HTMLElement, hint?: string): HTMLElement =>
      el('label', { className: 'form-row' }, el('span', { textContent: label }), input, hint ? el('small', { textContent: hint }) : null)

    // A submit button, so Enter in any field (and Go on a phone keyboard) submits.
    const ok = el('button', { type: 'submit', className: 'btn primary', textContent: isNew ? 'Add' : 'Done' })
    const cancel = button('Cancel', () => dialog.close(), 'btn')
    const form = el(
      'form',
      { className: 'form', noValidate: true },
      field('Name', name),
      kind === 'external'
        ? field('URL', url, '{host} becomes the host name you opened the launcher with. A path like /grafana/ stays on this server.')
        : el('p', { className: 'sub', textContent: `Signal K webapp ${existing?.kind === 'signalk' ? existing.webapp : ''}` }),
      field('Open in', target, 'Own tab, kept open: tapping the tile again returns to the open app instead of reloading it.'),
      field('Icon URL', iconUrl),
      el('label', { className: 'form-row inline' }, ownColor, el('span', { textContent: 'Own tile colour' }), color),
      error,
      el('div', { className: 'actions' }, cancel, ok)
    )
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      submit()
    })

    function submit(): void {
      const base = {
        id: existing?.id ?? newId(),
        name: name.value,
        target: target.value,
        iconUrl: iconUrl.value,
        color: ownColor.checked ? color.value : undefined
      }
      const candidate =
        existing?.kind === 'signalk'
          ? { ...base, kind: 'signalk', webapp: existing.webapp }
          : { ...base, kind: 'external', url: url.value }
      try {
        const [app] = validateConfig({ apps: [candidate] }).apps
        update(upsert(apps, app!))
        dialog.close()
      } catch (e) {
        error.textContent = e instanceof ValidationError ? e.message.replace(/^apps\[0\]\./, '') : String(e)
      }
    }

    const dialog = openDialog(isNew ? 'Add an app' : `Edit ${existing.name}`, form)
    name.focus()
  }

  function editGroup(existing: GroupEntry | undefined): void {
    const isNew = existing === undefined
    const name = el('input', {
      className: 'field',
      value: existing?.name ?? '',
      maxLength: LIMITS.name,
      placeholder: 'optional'
    })
    const error = el('p', { className: 'status error', role: 'alert' })
    const ok = el('button', { type: 'submit', className: 'btn primary', textContent: isNew ? 'Add' : 'Done' })
    const cancel = button('Cancel', () => dialog.close(), 'btn')
    const form = el(
      'form',
      { className: 'form', noValidate: true },
      el(
        'label',
        { className: 'form-row' },
        el('span', { textContent: 'Title' }),
        name,
        el('small', {
          textContent: 'The apps below this line, up to the next group, share one frame. Empty shows the frame without a title.'
        })
      ),
      error,
      el('div', { className: 'actions' }, cancel, ok)
    )
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      try {
        const [group] = validateConfig({ apps: [{ kind: 'group', id: existing?.id ?? newId(), name: name.value }] }).apps
        update(upsert(apps, group!))
        dialog.close()
      } catch (e) {
        error.textContent = e instanceof ValidationError ? e.message.replace(/^apps\[0\]\./, '') : String(e)
      }
    })
    const dialog = openDialog(isNew ? 'Add a group' : 'Edit group', form)
    name.focus()
  }

  render()
  return { element, flush, isDirty, takeConflict }
}
