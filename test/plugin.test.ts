import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServerAPI } from '@signalk/server-api'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import createPlugin, { PLUGIN_ID } from '../src/index.js'

type Handler = (req: unknown, res: unknown) => Promise<void>

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'launcher-plugin-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function fakeApp(name?: unknown) {
  return {
    getDataDirPath: () => dir,
    getSelfPath: (path: string) => (path === 'name' ? name : undefined),
    setPluginStatus: vi.fn(),
    error: vi.fn(),
    debug: vi.fn()
  } as unknown as ServerAPI
}

function fakeRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    contentType: '',
    sent: '',
    status(code: number) {
      res.statusCode = code
      return res
    },
    json(body: unknown) {
      res.body = body
      return res
    },
    type(value: string) {
      res.contentType = value
      return res
    },
    send(body: string) {
      res.sent = body
      return res
    },
    set(name: string, value: string) {
      res.headers[name] = value
      return res
    }
  }
  return res
}

/** Records routes, split by whether they went through access(). */
function fakeRouter(withAccess: boolean) {
  const routes: { method: string; path: string; access: string; handler: Handler }[] = []
  const add = (access: string) => (method: string) => (path: string, handler: Handler) => {
    routes.push({ method, path, access, handler })
  }
  const admin = add('admin')
  const router: Record<string, unknown> = {
    get: admin('GET'),
    put: admin('PUT'),
    post: admin('POST'),
    delete: admin('DELETE')
  }
  if (withAccess) {
    router.access = (level: string) => ({ get: add(level)('GET'), put: add(level)('PUT') })
  }
  return { router, routes }
}

describe('plugin', () => {
  it('has the id the webapp calls', () => {
    expect(createPlugin(fakeApp()).id).toBe(PLUGIN_ID)
  })

  it('opens reading to read-only users and keeps changes admin-only', () => {
    const { router, routes } = fakeRouter(true)
    createPlugin(fakeApp()).registerWithRouter!(router as never)
    expect(routes.map(({ method, path, access }) => ({ method, path, access }))).toEqual([
      { method: 'GET', path: '/apps', access: 'readonly' },
      { method: 'GET', path: '/layouts', access: 'readonly' },
      { method: 'GET', path: '/layouts/:id', access: 'readonly' },
      { method: 'GET', path: '/manifest.webmanifest', access: 'readonly' },
      { method: 'PUT', path: '/apps', access: 'admin' },
      { method: 'POST', path: '/layouts', access: 'admin' },
      { method: 'PUT', path: '/layouts/:id', access: 'admin' },
      { method: 'DELETE', path: '/layouts/:id', access: 'admin' }
    ])
  })

  it('falls back to admin-only reading on servers without access()', () => {
    const { router, routes } = fakeRouter(false)
    createPlugin(fakeApp()).registerWithRouter!(router as never)
    expect(routes.every((r) => r.access === 'admin')).toBe(true)
  })

  it('saves through PUT and serves it through GET', async () => {
    const { router, routes } = fakeRouter(true)
    createPlugin(fakeApp()).registerWithRouter!(router as never)
    const get = routes.find((r) => r.method === 'GET')!.handler
    const put = routes.find((r) => r.method === 'PUT')!.handler

    const body = { apps: [{ id: 'fb', kind: 'signalk', name: 'Freeboard', webapp: '@signalk/freeboard-sk' }] }
    const putRes = fakeRes()
    await put({ body }, putRes)
    expect(putRes.statusCode).toBe(200)

    const getRes = fakeRes()
    await get({}, getRes)
    expect(getRes.statusCode).toBe(200)
    expect(getRes.headers['Cache-Control']).toBe('no-store')
    expect(getRes.body).toMatchObject({ version: 1, apps: [{ id: 'fb', target: 'same' }] })
  })

  it('answers 400 to invalid input', async () => {
    const { router, routes } = fakeRouter(true)
    createPlugin(fakeApp()).registerWithRouter!(router as never)
    const put = routes.find((r) => r.method === 'PUT')!.handler
    const res = fakeRes()
    await put({ body: { apps: 'nope' } }, res)
    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({ error: 'apps must be an array' })
  })

  it('names the manifest after the vessel, then after the saved title', async () => {
    const { router, routes } = fakeRouter(true)
    createPlugin(fakeApp('Paikea')).registerWithRouter!(router as never)
    const manifest = routes.find((r) => r.path === '/manifest.webmanifest')!.handler
    const put = routes.find((r) => r.method === 'PUT')!.handler

    const first = fakeRes()
    await manifest({}, first)
    expect(first.contentType).toBe('application/manifest+json')
    expect(JSON.parse(first.sent)).toMatchObject({ name: 'Paikea', short_name: 'Paikea' })

    await put({ body: { title: 'Bord', apps: [] } }, fakeRes())
    const second = fakeRes()
    await manifest({}, second)
    expect(JSON.parse(second.sent).name).toBe('Bord')
  })

  it('falls back to "Apps" without a vessel name', async () => {
    const { router, routes } = fakeRouter(true)
    createPlugin(fakeApp(undefined)).registerWithRouter!(router as never)
    const res = fakeRes()
    await routes.find((r) => r.path === '/manifest.webmanifest')!.handler({}, res)
    expect(JSON.parse(res.sent).name).toBe('Apps')
  })

  describe('layouts', () => {
    function routesOf() {
      const { router, routes } = fakeRouter(true)
      createPlugin(fakeApp('Paikea')).registerWithRouter!(router as never)
      const route = (method: string, path: string) => routes.find((r) => r.method === method && r.path === path)!.handler
      return {
        list: route('GET', '/layouts'),
        get: route('GET', '/layouts/:id'),
        put: route('PUT', '/layouts/:id'),
        post: route('POST', '/layouts'),
        del: route('DELETE', '/layouts/:id'),
        manifest: route('GET', '/manifest.webmanifest')
      }
    }

    it('creates, lists, saves and deletes a layout', async () => {
      const r = routesOf()
      const created = fakeRes()
      await r.post({ body: { name: 'Cockpit' } }, created)
      expect(created.statusCode).toBe(201)
      const { id } = created.body as { id: string }

      const listed = fakeRes()
      await r.list({}, listed)
      expect(listed.body).toEqual({ layouts: [{ id: 'default', name: 'Default' }, { id, name: 'Cockpit' }] })

      const saved = fakeRes()
      await r.put({ params: { id }, body: { name: 'Cockpit', rev: 1, apps: [] } }, saved)
      expect(saved.body).toMatchObject({ rev: 2 })

      const deleted = fakeRes()
      await r.del({ params: { id } }, deleted)
      expect(deleted.statusCode).toBe(204)

      const gone = fakeRes()
      await r.get({ params: { id } }, gone)
      expect(gone.statusCode).toBe(404)
    })

    it('answers 409 with the stored layout to an outdated save', async () => {
      const r = routesOf()
      await r.put({ params: { id: 'default' }, body: { apps: [] } }, fakeRes())
      await r.put({ params: { id: 'default' }, body: { rev: 1, apps: [] } }, fakeRes())
      const res = fakeRes()
      await r.put({ params: { id: 'default' }, body: { rev: 1, apps: [] } }, res)
      expect(res.statusCode).toBe(409)
      expect(res.body).toMatchObject({ current: { rev: 2 } })
    })

    it('answers 400 to deleting the default layout', async () => {
      const res = fakeRes()
      await routesOf().del({ params: { id: 'default' } }, res)
      expect(res.statusCode).toBe(400)
    })

    it('builds the manifest for the asked layout and falls back for an unknown one', async () => {
      const r = routesOf()
      const created = fakeRes()
      await r.post({ body: { name: 'Cockpit' } }, created)
      const { id } = created.body as { id: string }
      await r.put({ params: { id }, body: { title: 'Cockpit', apps: [] } }, fakeRes())

      const own = fakeRes()
      await r.manifest({ query: { layout: id } }, own)
      expect(JSON.parse(own.sent)).toMatchObject({ name: 'Cockpit', start_url: `/signalk-app-launcher/?layout=${id}` })

      const unknown = fakeRes()
      await r.manifest({ query: { layout: 'nope' } }, unknown)
      expect(JSON.parse(unknown.sent)).toMatchObject({ name: 'Paikea', start_url: '/signalk-app-launcher/' })
    })
  })
})
