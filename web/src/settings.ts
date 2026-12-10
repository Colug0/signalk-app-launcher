// The layouts page: pick the layout this device shows; admins also add,
// copy, rename and delete layouts.
import { LIMITS } from '../../src/shared/apps'
import { DEFAULT_LAYOUT, type LayoutSummary } from '../../src/shared/layouts'
import { createLayout, deleteLayout, listLayouts, loadLayout, saveLayout, ConflictError } from './api'
import { button, el, openDialog } from './dom'
import { describeError } from './edit'

export interface SettingsContext {
  /** The layout this device shows. */
  current: string
  editable: boolean
  /** The device switches to another layout. */
  onSelect: (id: string) => void
  onClose: () => void
}

export interface Settings {
  element: HTMLElement
  /** Reads the list from the server again. */
  refresh: () => Promise<void>
}

export function createSettings(ctx: SettingsContext): Settings {
  let layouts: LayoutSummary[] = []
  let current = ctx.current
  const status = el('p', { className: 'status', role: 'status' })
  const list = el('ol', { className: 'edit-list' })
  const element = el(
    'section',
    { className: 'editor' },
    el(
      'header',
      { className: 'bar' },
      el('span'),
      el('h1', { textContent: 'Layouts' }),
      button('Done', () => ctx.onClose(), 'btn primary')
    ),
    status,
    el('p', {
      className: 'sub hint',
      textContent: 'Choose the layout this device shows. The choice is kept on this device only; the layouts are stored on the server.'
    }),
    list,
    ctx.editable
      ? el('div', { className: 'add' }, button('+ New layout', () => askName('New layout', '', (name) => create(name)), 'btn'))
      : el('p', { className: 'sub hint', textContent: 'An administrator can add and change layouts.' })
  )

  const setStatus = (content: Node | string, error = false): void => {
    status.replaceChildren(content)
    status.classList.toggle('error', error)
  }

  function render(): void {
    if (layouts.length === 0) {
      list.replaceChildren(el('li', { className: 'empty', textContent: 'Loading…' }))
      return
    }
    list.replaceChildren(
      ...layouts.map((layout) => {
        const isCurrent = layout.id === current
        const pick = el(
          'button',
          { type: 'button', className: isCurrent ? 'pick chosen' : 'pick' },
          el('span', { className: 'mark', textContent: isCurrent ? '●' : '○' }),
          el(
            'span',
            { className: 'label' },
            el('span', { className: 'title', textContent: layout.name }),
            el('span', { className: 'sub', textContent: isCurrent ? 'Shown on this device' : 'Tap to show on this device' })
          )
        )
        pick.setAttribute('aria-pressed', String(isCurrent))
        pick.addEventListener('click', () => select(layout.id))
        const controls = ctx.editable
          ? el(
              'span',
              { className: 'controls' },
              button('✎', () => askName('Rename layout', layout.name, (name) => rename(layout, name)), 'icon-btn', `Rename ${layout.name}`),
              button('⧉', () => askName('Copy layout', `${layout.name} copy`, (name) => create(name, layout.id)), 'icon-btn', `Copy ${layout.name}`),
              layout.id === DEFAULT_LAYOUT
                ? null
                : button('✕', () => void remove(layout), 'icon-btn danger', `Delete ${layout.name}`)
            )
          : null
        return el('li', { className: 'row layout-row' }, pick, controls)
      })
    )
  }

  function select(id: string): void {
    current = id
    render()
    ctx.onSelect(id)
  }

  async function refresh(): Promise<void> {
    try {
      layouts = await listLayouts()
      if (!layouts.some((l) => l.id === current)) {
        // Deleted elsewhere: this device falls back to Default.
        setStatus('The layout this device showed was deleted. It now shows Default.', true)
        select(DEFAULT_LAYOUT)
      }
      render()
    } catch (error) {
      setStatus(describeError(error), true)
    }
  }

  /** Runs a change, then reloads the list; errors go to the status line. */
  async function change(work: () => Promise<void>): Promise<void> {
    setStatus('Saving…')
    try {
      await work()
      setStatus('')
    } catch (error) {
      setStatus(describeError(error), true)
    }
    await refresh()
  }

  function create(name: string, from?: string): Promise<void> {
    return change(async () => {
      const { id } = await createLayout(name, from)
      await refresh()
      select(id)
    })
  }

  function rename(layout: LayoutSummary, name: string): Promise<void> {
    return change(async () => {
      // Read first so the save carries the current revision and keeps the apps.
      for (let attempt = 0; ; attempt++) {
        const config = await loadLayout(layout.id)
        try {
          await saveLayout(layout.id, { ...config, name })
          return
        } catch (error) {
          if (!(error instanceof ConflictError) || attempt > 0) throw error
        }
      }
    })
  }

  async function remove(layout: LayoutSummary): Promise<void> {
    const text =
      layout.id === current
        ? `Delete "${layout.name}"? This device and every other device showing it switch to Default.`
        : `Delete "${layout.name}"? Devices showing it switch to Default.`
    if (!confirm(text)) return
    await change(async () => {
      await deleteLayout(layout.id)
      if (layout.id === current) select(DEFAULT_LAYOUT)
    })
  }

  function askName(title: string, value: string, onOk: (name: string) => Promise<void>): void {
    const name = el('input', { className: 'field', value, maxLength: LIMITS.layoutName, required: true })
    const error = el('p', { className: 'status error', role: 'alert' })
    const ok = el('button', { type: 'submit', className: 'btn primary', textContent: 'OK' })
    const form = el(
      'form',
      { className: 'form', noValidate: true },
      el('label', { className: 'form-row' }, el('span', { textContent: 'Name' }), name),
      error,
      el('div', { className: 'actions' }, button('Cancel', () => dialog.close(), 'btn'), ok)
    )
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const trimmed = name.value.trim()
      if (!trimmed) {
        error.textContent = 'Please enter a name.'
        return
      }
      dialog.close()
      void onOk(trimmed)
    })
    const dialog = openDialog(title, form)
    name.select()
  }

  render()
  void refresh()
  return { element, refresh }
}
