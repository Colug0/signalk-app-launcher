import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EMPTY_CONFIG, LIMITS, validateConfig, ValidationError, type LauncherConfig } from './shared/apps.js'
import { DEFAULT_LAYOUT, isLayoutId, layoutName, sortLayouts, type LayoutSummary } from './shared/layouts.js'

/** The default layout; the file name stays as before so older versions still read it. */
export const CONFIG_FILE = 'apps.json'
/** Folder for the other layouts, one file each. */
export const LAYOUT_DIR = 'layouts'

export class NotFoundError extends Error {}

/** A save based on an older revision than the stored one. */
export class ConflictError extends Error {
  constructor(readonly current: LauncherConfig) {
    super('The layout was changed in the meantime')
  }
}

/**
 * Keeps the layouts in the plugin's data directory, which survives plugin
 * updates (the install directory does not). Writes run one at a time.
 */
export class LayoutStore {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly dir: string) {}

  private fileOf(id: string): string {
    if (id === DEFAULT_LAYOUT) return join(this.dir, CONFIG_FILE)
    if (!isLayoutId(id)) throw new NotFoundError(`No layout "${id}"`)
    return join(this.dir, LAYOUT_DIR, `${id}.json`)
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work)
    this.queue = run.catch(() => undefined)
    return run
  }

  async load(id: string = DEFAULT_LAYOUT): Promise<LauncherConfig> {
    const file = this.fileOf(id)
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        if (id === DEFAULT_LAYOUT) return structuredClone(EMPTY_CONFIG)
        throw new NotFoundError(`No layout "${id}"`)
      }
      throw error
    }
    return validateConfig(JSON.parse(text))
  }

  /** All layouts, Default first. Files that cannot be read are left out. */
  async list(): Promise<LayoutSummary[]> {
    const ids = [DEFAULT_LAYOUT, ...(await this.otherIds())]
    const result: LayoutSummary[] = []
    for (const id of ids) {
      try {
        result.push({ id, name: layoutName(await this.load(id), id) })
      } catch {
        // a broken file must not hide the others
      }
    }
    return sortLayouts(result)
  }

  private async otherIds(): Promise<string[]> {
    let files: string[]
    try {
      files = await readdir(join(this.dir, LAYOUT_DIR))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    return files
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -'.json'.length))
      .filter((id) => isLayoutId(id) && id !== DEFAULT_LAYOUT)
  }

  /**
   * Validates and stores a layout. When the input carries a revision, it must
   * match the stored one, else ConflictError. The stored revision goes up by one.
   */
  async save(id: string, input: unknown): Promise<LauncherConfig> {
    const config = validateConfig(input)
    return this.serial(async () => {
      let current: LauncherConfig | undefined
      try {
        current = await this.load(id)
      } catch (error) {
        // A damaged file (bad JSON or content) may be replaced by a save
        // without revision, as before layouts. Missing files and I/O errors still fail.
        const damaged = error instanceof SyntaxError || error instanceof ValidationError
        if (!damaged || config.rev !== undefined) throw error
      }
      const currentRev = current?.rev ?? 0
      if (current && config.rev !== undefined && config.rev !== currentRev) throw new ConflictError(current)
      const next: LauncherConfig = { ...config, rev: currentRev + 1 }
      await this.write(id, next)
      return next
    })
  }

  /** Creates a layout, empty or as a copy of `from`; returns its id and content. */
  async create(input: { name?: unknown; from?: unknown }): Promise<{ id: string; config: LauncherConfig }> {
    const { name } = validateConfig({ name: input.name, apps: [] })
    if (!name) throw new ValidationError('name must not be empty')
    if (input.from !== undefined && !isLayoutId(input.from)) throw new ValidationError('from is not a layout id')
    return this.serial(async () => {
      if ((await this.otherIds()).length + 1 >= LIMITS.layouts) {
        throw new ValidationError(`at most ${LIMITS.layouts} layouts are allowed`)
      }
      const source = input.from === undefined ? structuredClone(EMPTY_CONFIG) : await this.load(input.from as string)
      const id = randomUUID()
      const config: LauncherConfig = { ...source, name, rev: 1 }
      await this.write(id, config)
      return { id, config }
    })
  }

  async remove(id: string): Promise<void> {
    if (id === DEFAULT_LAYOUT) throw new ValidationError('The default layout cannot be deleted')
    const file = this.fileOf(id)
    return this.serial(async () => {
      try {
        await unlink(file)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new NotFoundError(`No layout "${id}"`)
        throw error
      }
    })
  }

  /** Replaces the file atomically. */
  private async write(id: string, config: LauncherConfig): Promise<void> {
    const file = this.fileOf(id)
    await mkdir(join(file, '..'), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    try {
      await writeFile(tmp, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
      await rename(tmp, file)
    } catch (error) {
      // Leave no half-written temp file behind; the original error counts.
      await unlink(tmp).catch(() => undefined)
      throw error
    }
  }
}
