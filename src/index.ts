import type { Plugin, PluginRouter, ServerAPI } from '@signalk/server-api'
import type { Request, RequestHandler, Response } from 'express'
import { buildManifest, vesselName } from './manifest.js'
import { effectiveTitle, ValidationError, type LauncherConfig } from './shared/apps.js'
import { DEFAULT_LAYOUT, isLayoutId } from './shared/layouts.js'
import { ConflictError, LayoutStore, NotFoundError } from './store.js'

export const PLUGIN_ID = 'signalk-app-launcher'

// The typings promise access(), but servers before 2.35 hand over a plain
// Express router without it.
function hasAccess(router: PluginRouter): boolean {
  return typeof (router as { access?: unknown }).access === 'function'
}

export default function (app: ServerAPI): Plugin {
  let store: LayoutStore | undefined

  const getStore = (): LayoutStore => {
    store ??= new LayoutStore(app.getDataDirPath())
    return store
  }

  const layoutParam = (req: Request): string => String(req.params?.id ?? DEFAULT_LAYOUT)

  /** Maps store errors to HTTP answers; anything unexpected is logged as a 500. */
  const fail = (res: Response, error: unknown, what: string): void => {
    if (error instanceof ValidationError || error instanceof SyntaxError) {
      res.status(400).json({ error: error.message })
    } else if (error instanceof NotFoundError) {
      res.status(404).json({ error: error.message })
    } else if (error instanceof ConflictError) {
      res.status(409).json({ error: error.message, current: error.current })
    } else {
      app.error(`Could not ${what}: ${String(error)}`)
      res.status(500).json({ error: `Could not ${what}` })
    }
  }

  const listLayouts = async (_req: Request, res: Response): Promise<void> => {
    try {
      res.set('Cache-Control', 'no-store')
      res.json({ layouts: await getStore().list() })
    } catch (error) {
      fail(res, error, 'list the layouts')
    }
  }

  const readLayout = async (req: Request, res: Response): Promise<void> => {
    try {
      res.set('Cache-Control', 'no-store')
      res.json(await getStore().load(layoutParam(req)))
    } catch (error) {
      fail(res, error, 'read the app list')
    }
  }

  const writeLayout = async (req: Request, res: Response): Promise<void> => {
    try {
      res.json(await getStore().save(layoutParam(req), req.body))
    } catch (error) {
      fail(res, error, 'save the app list')
    }
  }

  const createLayout = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = (req.body ?? {}) as { name?: unknown; from?: unknown }
      const { id, config } = await getStore().create({ name: body.name, from: body.from })
      res.status(201).json({ id, config })
    } catch (error) {
      fail(res, error, 'create the layout')
    }
  }

  const deleteLayout = async (req: Request, res: Response): Promise<void> => {
    try {
      await getStore().remove(layoutParam(req))
      res.status(204).send('')
    } catch (error) {
      fail(res, error, 'delete the layout')
    }
  }

  const readManifest = async (req: Request, res: Response): Promise<void> => {
    const asked = req.query?.layout
    const layout = isLayoutId(asked) ? asked : DEFAULT_LAYOUT
    let config: LauncherConfig | undefined
    try {
      config = await getStore().load(layout)
    } catch (error) {
      // A broken or deleted layout must not break installing the page; use the defaults.
      if (!(error instanceof NotFoundError)) app.error(`Could not read the app list for the manifest: ${String(error)}`)
    }
    const title = effectiveTitle(config ?? {}, vesselName(app.getSelfPath('name')))
    res.set('Cache-Control', 'no-cache')
    res.type('application/manifest+json').send(JSON.stringify(buildManifest(title, config ? layout : undefined)))
  }

  const plugin: Plugin = {
    id: PLUGIN_ID,
    name: 'App Launcher',
    description: 'Start page for Signal K webapps and other apps on the boat server',

    start() {
      app.setPluginStatus('Ready')
    },

    stop() {},

    // Nothing to set in the admin form: the app lists are edited in the webapp.
    schema: () => ({ type: 'object', properties: {} }),

    registerWithRouter(router) {
      // Reading is open to read-only users (and to anonymous visitors when the
      // server allows read-only access), so the start page works on a phone
      // without logging in. Servers before 2.35 have no access(); there these
      // routes stay admin-only.
      const read = (path: string, handler: RequestHandler): void => {
        if (hasAccess(router)) router.access('readonly').get(path, handler)
        else router.get(path, handler)
      }
      read('/apps', readLayout)
      read('/layouts', listLayouts)
      read('/layouts/:id', readLayout)
      read('/manifest.webmanifest', readManifest)
      // Changing stays admin-only: routes registered directly are admin-gated.
      // /apps is the default layout, kept for older webapps.
      router.put('/apps', writeLayout)
      router.post('/layouts', createLayout)
      router.put('/layouts/:id', writeLayout)
      router.delete('/layouts/:id', deleteLayout)
    }
  }

  return plugin
}
