// Dev server with a fake Signal K server behind the webapp, for trying the UI
// without a real server: npx vite --config vite.mock.config.ts
// The cookie mock-level=admin|readonly|denied picks what the fake server
// allows (default admin), e.g. document.cookie = 'mock-level=readonly'.
import { mkdtempSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig, mergeConfig, type Plugin } from 'vite'
import base from './vite.config'
import { buildManifest } from './src/manifest'
import { effectiveTitle, ValidationError, type LauncherConfig } from './src/shared/apps'
import { isLayoutId } from './src/shared/layouts'
import { ConflictError, LayoutStore, NotFoundError } from './src/store'

const VESSEL_NAME = 'Sea Breeze'

const levelOf = (req: IncomingMessage): string =>
  /(?:^|;\s*)mock-level=([a-z]+)/.exec(req.headers.cookie ?? '')?.[1] ?? 'admin'

const webapps = [
  // The icon path does not exist here, so the tile shows the initials fallback.
  { name: '@signalk/freeboard-sk', description: 'Chart plotter', signalk: { displayName: 'Freeboard-SK', appIcon: './assets/icons/icon-192x192.png' } },
  { name: '@mxtommy/kip', description: 'Instrument panel', signalk: { displayName: 'KIP' } },
  { name: '@signalk/instrumentpanel', description: 'Instrument panel (classic)' },
  { name: 'signalk-anchoralarm-plugin', description: 'Anchor alarm', signalk: { displayName: 'Anchor Alarm' } },
  { name: 'signalk-app-launcher', description: 'This launcher' }
]

const example: LauncherConfig = {
  version: 1,
  apps: [
    { id: 'fb', kind: 'signalk', name: 'Freeboard-SK', webapp: '@signalk/freeboard-sk', target: 'same' },
    { id: 'g-nav', kind: 'group', name: 'Navigation' },
    { id: 'kip', kind: 'signalk', name: 'KIP', webapp: '@mxtommy/kip', target: 'reuse' },
    { id: 'radar', kind: 'external', name: 'Radar', url: 'http://{host}:3002/', target: 'reuse', color: '#2e7d32' },
    { id: 'g-sys', kind: 'group', name: 'System' },
    { id: 'graf', kind: 'external', name: 'Grafana', url: 'http://{host}:3001/', target: 'new' },
    { id: 'ha', kind: 'external', name: 'Home Assistant', url: 'http://{host}:8123/', target: 'same', color: '#18bcf2' },
    { id: 'nr', kind: 'external', name: 'Node-RED', url: 'http://{host}:1880/', target: 'new', color: '#8f0000' },
    { id: 'g-plain', kind: 'group' },
    { id: 'logs', kind: 'external', name: 'Data Logs', url: '/grafana/', target: 'same', color: '#6a4c93' }
  ]
}

// The real store, in a fresh temp folder per start, seeded with the example
// as Default and a smaller "Cockpit" layout.
const store = new LayoutStore(mkdtempSync(join(tmpdir(), 'launcher-mock-')))
const seeded = (async () => {
  await store.save('default', example)
  const { id, config } = await store.create({ name: 'Cockpit' })
  await store.save(id, { ...config, apps: example.apps.filter((a) => ['fb', 'kip', 'radar'].includes(a.id)) })
})()

function send(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

const fakeServer: Plugin = {
  name: 'fake-signalk',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const level = levelOf(req)
      const url = req.url ?? ''
      if (url.startsWith('/skServer/loginStatus')) {
        return send(res, 200, {
          status: level === 'admin' ? 'loggedIn' : 'notLoggedIn',
          authenticationRequired: true,
          readOnlyAccess: level !== 'denied',
          ...(level === 'admin' && { userLevel: 'admin' })
        })
      }
      if (url.startsWith('/signalk/v1/api/vessels/self/name')) {
        return send(res, 200, VESSEL_NAME)
      }
      if (url.startsWith('/skServer/webapps')) {
        return level === 'denied' ? send(res, 401, {}) : send(res, 200, webapps)
      }
      const api = '/plugins/signalk-app-launcher'
      if (!url.startsWith(api)) return next()
      await seeded
      const { pathname, searchParams } = new URL(url, 'http://mock')
      const path = pathname.slice(api.length)
      const method = req.method ?? 'GET'
      if (level === 'denied') return send(res, 401, {})
      const admin = level === 'admin'
      try {
        if (path === '/manifest.webmanifest') {
          const asked = searchParams.get('layout')
          const layout = isLayoutId(asked) ? asked : 'default'
          const config = await store.load(layout).catch(() => undefined)
          return send(res, 200, buildManifest(effectiveTitle(config ?? {}, VESSEL_NAME), config ? layout : undefined))
        }
        if (path === '/layouts') {
          if (method === 'GET') return send(res, 200, { layouts: await store.list() })
          if (method === 'POST') {
            if (!admin) return send(res, 401, {})
            const body = (await readBody(req)) as { name?: unknown; from?: unknown }
            return send(res, 201, await store.create(body))
          }
        }
        const match = /^\/(?:apps|layouts\/([^/]+))$/.exec(path)
        if (match) {
          const id = decodeURIComponent(match[1] ?? 'default')
          if (method === 'GET') return send(res, 200, await store.load(id))
          if (!admin) return send(res, 401, {})
          if (method === 'PUT') return send(res, 200, await store.save(id, await readBody(req)))
          if (method === 'DELETE') {
            await store.remove(id)
            res.statusCode = 204
            return res.end()
          }
        }
        return send(res, 404, { error: 'not found' })
      } catch (error) {
        if (error instanceof ValidationError || error instanceof SyntaxError) return send(res, 400, { error: error.message })
        if (error instanceof NotFoundError) return send(res, 404, { error: error.message })
        if (error instanceof ConflictError) return send(res, 409, { error: error.message, current: error.current })
        return send(res, 500, { error: String(error) })
      }
    })
  }
}

export default mergeConfig(base, defineConfig({ plugins: [fakeServer], server: { host: '127.0.0.1', port: 5175 } }))
