// Which layout this device shows. Stored in the browser only: the server
// cannot tell phones apart without a login.
import { DEFAULT_LAYOUT, isLayoutId } from '../../src/shared/layouts'

const KEY = 'signalk-app-launcher.layout'

/** Storage can be missing or throw (private mode, blocked site data). */
function storage(): Storage | undefined {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

export function storedLayout(): string | undefined {
  try {
    const id = storage()?.getItem(KEY)
    return isLayoutId(id) ? id : undefined
  } catch {
    return undefined
  }
}

/**
 * Default is stored as a value too: a missing key means "never chosen",
 * and only then does ?layout= of a home screen app's start URL count.
 */
export function storeLayout(id: string): void {
  try {
    storage()?.setItem(KEY, id)
  } catch {
    // not stored; the device shows Default next time
  }
}

/** The ?layout= of the address, set by a home screen app's start URL. */
export function layoutFromUrl(): string | undefined {
  const id = new URLSearchParams(location.search).get('layout')
  return isLayoutId(id) ? id : undefined
}

/** The device's own choice wins; a fresh device (or iOS home screen app) takes the address. */
export function chosenLayout(): string {
  return storedLayout() ?? layoutFromUrl() ?? DEFAULT_LAYOUT
}
