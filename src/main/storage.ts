import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { app, shell } from 'electron'
import { FRAGMENT_EXT, type Fragment, fragmentFile, parseFragment } from '../shared/fragment'
import type { LibraryItem } from '../shared/api'
import type { SavedStyle } from '../shared/styles'
import { settings } from './settings'

const DAY = 86_400_000
const inUserData = (...parts: string[]): string => join(app.getPath('userData'), ...parts)
const hash = (s: string): string => createHash('sha1').update(s).digest('hex').slice(0, 16)
const pathKey = (path: string): string => hash(resolve(path).toLowerCase())

/** One file at a time, through a temporary one: a crash never leaves half a file. */
let queue: Promise<unknown> = Promise.resolve()
export function writeSafe(path: string, text: string): Promise<void> {
  const job = queue.then(async () => {
    const tmp = `${path}.tmp`
    await writeFile(tmp, text, 'utf8')
    await rename(tmp, path)
  })
  queue = job.catch(() => {})
  return job
}

export const readIfExists = async (path: string): Promise<string | null> =>
  existsSync(path) ? readFile(path, 'utf8') : null

const cacheRoot = (): string => inUserData('media-cache')

export async function cacheDir(path: string): Promise<string> {
  const s = await stat(path)
  const dir = join(cacheRoot(), hash(`${resolve(path)}|${s.size}|${s.mtimeMs}`))
  await mkdir(dir, { recursive: true })
  await utimes(dir, new Date(), new Date())
  return dir
}

export async function cleanCache(): Promise<void> {
  for (const name of await readdir(cacheRoot()).catch(() => [])) {
    const dir = join(cacheRoot(), name)
    if (Date.now() - (await stat(dir)).mtimeMs > settings().files.cacheDays * DAY) await rm(dir, { recursive: true, force: true })
  }
}

// A copy of the translation from before each session.
const backupDir = (path: string): string => inUserData('backups', pathKey(path))

export async function backup(path: string): Promise<void> {
  const text = await readIfExists(path)
  if (text === null) return
  const dir = backupDir(path)
  await mkdir(dir, { recursive: true })
  const names = (await readdir(dir)).sort()
  if (names.length && (await readFile(join(dir, names.at(-1)!), 'utf8')) === text) return
  const name = `${new Date().toISOString().replace(/[:.]/g, '-')}.ass`
  await writeFile(join(dir, name), text, 'utf8')
  for (const old of [...names, name].slice(0, -settings().files.backupsPerEpisode)) await rm(join(dir, old))
}

async function openFolder(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  await shell.openPath(dir)
}
export const openBackups = (path: string): Promise<void> => openFolder(backupDir(path))

const projectFile = (path: string): string => inUserData('projects', `${pathKey(path)}.json`)

export async function loadProject(path: string): Promise<unknown> {
  const text = await readIfExists(projectFile(path))
  try { return text && JSON.parse(text) } catch { return null }
}
export async function saveProject(path: string, state: unknown): Promise<void> {
  await mkdir(inUserData('projects'), { recursive: true })
  await writeSafe(projectFile(path), JSON.stringify(state))
}

/** The chat, the position and the backups. What is already at the new place is kept under another name. */
export const projectMoves = (from: string, to: string): [from: string, to: string][] =>
  [[projectFile(from), projectFile(to)], [backupDir(from), backupDir(to)]].flatMap(([old, next]): [string, string][] =>
    !existsSync(old) ? [] : existsSync(next) ? [[next, `${next}.${Date.now()}`], [old, next]] : [[old, next]])

const stylesFile = (): string => inUserData('styles.json')
export const savedStyles = async (): Promise<SavedStyle[]> => JSON.parse((await readIfExists(stylesFile())) ?? '[]')
export const saveStyles = (styles: SavedStyle[]): Promise<void> => writeSafe(stylesFile(), JSON.stringify(styles, null, 2))

const libraryDir = (): string => settings().files.libraryDir || inUserData('library')
export const openLibrary = (): Promise<void> => openFolder(libraryDir())

/** Skips invalid fragments: people can put anything in the folder. */
export async function library(): Promise<LibraryItem[]> {
  const names = (await readdir(libraryDir()).catch(() => [])).filter((n) => n.endsWith(FRAGMENT_EXT)).sort()
  const items = await Promise.all(names.map(async (file) => {
    try { return { file, fragment: parseFragment(await readFile(join(libraryDir(), file), 'utf8')) } } catch { return null }
  }))
  return items.filter((i) => i !== null)
}

const fragmentPath = (file: string): string => {
  if (/[\\/]/.test(file) || !file.endsWith(FRAGMENT_EXT)) throw new Error('Неприпустима назва фрагмента')
  return join(libraryDir(), file)
}

export async function saveFragment(f: Fragment, keepsOld = false): Promise<void> {
  const file = fragmentFile(f.name)
  if (file === FRAGMENT_EXT) throw new Error('Введіть назву фрагмента')
  await mkdir(libraryDir(), { recursive: true })
  if (keepsOld && existsSync(fragmentPath(file))) {
    // Trash a copy: after a failure the old file is still in place.
    const copy = `${file.slice(0, -FRAGMENT_EXT.length)} ${Date.now()}${FRAGMENT_EXT}`
    await copyFile(fragmentPath(file), fragmentPath(copy))
    try { await deleteFragment(copy) } finally { await rm(fragmentPath(copy), { force: true }) }
  }
  await writeSafe(fragmentPath(file), JSON.stringify(f, null, 2))
}
export const deleteFragment = (file: string): Promise<void> => shell.trashItem(resolve(fragmentPath(file)))
