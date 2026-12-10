import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ValidationError } from '../src/shared/apps.js'
import { CONFIG_FILE, ConflictError, LAYOUT_DIR, LayoutStore, NotFoundError } from '../src/store.js'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'launcher-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const app = (id: string) => ({ id, kind: 'external', name: id, url: '/x/' })

describe('LayoutStore, default layout', () => {
  it('returns an empty list before anything is saved', async () => {
    expect(await new LayoutStore(dir).load()).toEqual({ version: 1, apps: [] })
  })

  it('saves and loads, creating the directory', async () => {
    const store = new LayoutStore(join(dir, 'sub'))
    await store.save('default', { apps: [app('a'), app('b')] })
    const loaded = await store.load()
    expect(loaded.apps.map((a) => a.id)).toEqual(['a', 'b'])
  })

  it('keeps the default layout in apps.json, readable by older versions', async () => {
    await new LayoutStore(dir).save('default', { apps: [app('a')] })
    const saved = JSON.parse(await readFile(join(dir, CONFIG_FILE), 'utf8'))
    expect(saved).toMatchObject({ version: 1, rev: 1, apps: [{ id: 'a' }] })
  })

  it('does not write invalid input and leaves no temp file', async () => {
    const store = new LayoutStore(dir)
    await store.save('default', { apps: [app('a')] })
    await expect(store.save('default', { apps: [{ id: 'x' }] })).rejects.toThrow(ValidationError)
    expect((await store.load()).apps.map((a) => a.id)).toEqual(['a'])
    expect(await readdir(dir)).toEqual([CONFIG_FILE])
  })

  it('keeps the last of several concurrent saves without a revision', async () => {
    const store = new LayoutStore(dir)
    await Promise.all([1, 2, 3, 4, 5].map((n) => store.save('default', { apps: [app(`a${n}`)] })))
    const saved = JSON.parse(await readFile(join(dir, CONFIG_FILE), 'utf8'))
    expect(saved.apps[0].id).toBe('a5')
    expect(saved.rev).toBe(5)
  })

  it('rejects a corrupt file instead of serving it', async () => {
    await writeFile(join(dir, CONFIG_FILE), '{"apps":[{"id":1}]}')
    await expect(new LayoutStore(dir).load()).rejects.toThrow(ValidationError)
  })

  it('lets a save without revision replace a damaged file, but not one with revision', async () => {
    await writeFile(join(dir, CONFIG_FILE), '{ broken')
    const store = new LayoutStore(dir)
    await expect(store.save('default', { rev: 0, apps: [] })).rejects.toThrow(SyntaxError)
    await expect(store.save('default', { apps: [app('a')] })).resolves.toMatchObject({ rev: 1 })
    expect((await store.load()).apps).toHaveLength(1)
  })

  it('cannot be deleted', async () => {
    await expect(new LayoutStore(dir).remove('default')).rejects.toThrow(ValidationError)
  })
})

describe('LayoutStore, revisions', () => {
  it('counts up and accepts a save based on the stored revision', async () => {
    const store = new LayoutStore(dir)
    const first = await store.save('default', { apps: [] })
    expect(first.rev).toBe(1)
    const second = await store.save('default', { rev: 1, apps: [app('a')] })
    expect(second.rev).toBe(2)
  })

  it('refuses a save based on an older revision and hands back the stored one', async () => {
    const store = new LayoutStore(dir)
    await store.save('default', { apps: [app('a')] })
    await store.save('default', { rev: 1, apps: [app('b')] })
    const error = await store.save('default', { rev: 1, apps: [app('c')] }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ConflictError)
    expect((error as ConflictError).current).toMatchObject({ rev: 2, apps: [{ id: 'b' }] })
  })

  it('treats a file without revision (0.2.0) as revision 0', async () => {
    await writeFile(join(dir, CONFIG_FILE), JSON.stringify({ version: 1, apps: [app('a')] }))
    const store = new LayoutStore(dir)
    await expect(store.save('default', { rev: 0, apps: [] })).resolves.toMatchObject({ rev: 1 })
  })
})

describe('LayoutStore, more layouts', () => {
  it('lists only Default at first', async () => {
    expect(await new LayoutStore(dir).list()).toEqual([{ id: 'default', name: 'Default' }])
  })

  it('creates an empty layout and lists it by name', async () => {
    const store = new LayoutStore(dir)
    const { id, config } = await store.create({ name: ' Cockpit ' })
    expect(config).toEqual({ version: 1, name: 'Cockpit', rev: 1, apps: [] })
    expect(await readdir(join(dir, LAYOUT_DIR))).toEqual([`${id}.json`])
    expect(await store.list()).toEqual([
      { id: 'default', name: 'Default' },
      { id, name: 'Cockpit' }
    ])
  })

  it('clones a layout, leaving the source alone', async () => {
    const store = new LayoutStore(dir)
    await store.save('default', { title: 'Paikea', apps: [app('a')] })
    const { id, config } = await store.create({ name: 'Salon', from: 'default' })
    expect(config).toMatchObject({ name: 'Salon', title: 'Paikea', rev: 1, apps: [{ id: 'a' }] })
    await store.save(id, { ...config, apps: [] })
    expect((await store.load('default')).apps).toHaveLength(1)
  })

  it('needs a name', async () => {
    await expect(new LayoutStore(dir).create({ name: '  ' })).rejects.toThrow(ValidationError)
  })

  it('answers NotFound for an unknown or unsafe id', async () => {
    const store = new LayoutStore(dir)
    await expect(store.load('nope')).rejects.toThrow(NotFoundError)
    await expect(store.load('../apps')).rejects.toThrow(NotFoundError)
    await expect(store.save('nope', { apps: [] })).rejects.toThrow(NotFoundError)
    await expect(store.create({ name: 'x', from: 'nope' })).rejects.toThrow(NotFoundError)
    await expect(store.remove('nope')).rejects.toThrow(NotFoundError)
  })

  it('deletes a layout', async () => {
    const store = new LayoutStore(dir)
    const { id } = await store.create({ name: 'Cockpit' })
    await store.remove(id)
    await expect(store.load(id)).rejects.toThrow(NotFoundError)
    expect(await store.list()).toHaveLength(1)
  })

  it('leaves a broken layout file out of the list', async () => {
    const store = new LayoutStore(dir)
    await store.create({ name: 'Cockpit' })
    await writeFile(join(dir, LAYOUT_DIR, 'broken.json'), '{')
    expect((await store.list()).map((l) => l.name)).toEqual(['Default', 'Cockpit'])
  })
})
