import { existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { app } from 'electron'
import type { Folder } from '../shared/api'
import { settings } from './settings'
import { projectMoves, writeSafe } from './storage'

export const VIDEO = ['mkv', 'mp4', 'webm', 'avi', 'mov', 'm4v']

type Prefs = Pick<Folder, 'saveDir' | 'subsDir'>
interface Entry extends Prefs { path: string }

const prefsFile = (): string => join(app.getPath('userData'), 'folders.json')
const readAll = (): Entry[] => (existsSync(prefsFile()) ? JSON.parse(readFileSync(prefsFile(), 'utf8')) : [])
const isSame = (a: string, b: string): boolean => resolve(a).toLowerCase() === resolve(b).toLowerCase()

export const prefsOf = (dir: string): Prefs => readAll().find((e) => isSame(e.path, dir)) ?? { saveDir: '', subsDir: '' }

const nameOf = (path: string): string => basename(path, extname(path))
const workOf = (video: string, { saveDir }: Prefs): string =>
  join(saveDir || dirname(video), nameOf(video) + settings().files.workSuffix)

/** The folder of another series with a video whose translation would be the same file. */
function rivalOf(video: string, prefs: Prefs): string | undefined {
  const dir = dirname(workOf(video, prefs))
  return [{ path: dir, ...prefsOf(dir) }, ...readAll()]
    .filter((e) => isSame(e.saveDir || e.path, dir) && !isSame(e.path, dirname(video))).map((e) => e.path)
    .find((d) => VIDEO.some((x) => existsSync(join(d, `${nameOf(video)}.${x}`))))
}

/** "file" is a video, subtitles, or the translation itself. */
export function workPath(file: string, video: string | null): string {
  const { workSuffix } = settings().files
  if (file.endsWith(workSuffix)) return file
  const beside = join(dirname(file), nameOf(file) + workSuffix)
  // Only names of videos go to saveDir: only these files move when it changes.
  if (!video || nameOf(video) !== nameOf(file)) return beside
  const prefs = prefsOf(dirname(video))
  // Otherwise the episode would look untranslated.
  if (prefs.saveDir && !existsSync(prefs.saveDir)) throw new Error(`Не знайдено папку для перекладів: ${prefs.saveDir}. Підключіть диск або виберіть іншу папку у вкладці «Серії».`)
  const rival = rivalOf(video, prefs)
  if (rival) throw new Error(`Переклад не відкрито, бо в папці ${rival} є відео з такою самою назвою, і обидва переклади потрапили б в один файл. Перейменуйте одне з відео.`)
  const work = workOf(video, prefs)
  // A translation started from these subtitles can still be beside them.
  const isOld = !existsSync(work) && existsSync(beside) && !rivalOf(video, { ...prefs, saveDir: dirname(file) })
  return isOld ? beside : work
}

/** Beside the subtitles or in a folder that keeps its subtitles there. */
export function videoFor(ass: string): string | null {
  const { workSuffix } = settings().files
  const name = ass.endsWith(workSuffix) ? basename(ass, workSuffix) : nameOf(ass)
  const dir = dirname(ass)
  const owners = readAll().filter((e) => [e.saveDir, e.subsDir].some((d) => d && isSame(d, dir))).map((e) => e.path)
  return [dir, ...owners].flatMap((d) => VIDEO.map((x) => join(d, `${name}.${x}`))).find((f) => existsSync(f)) ?? null
}

/** Without subfolders. */
async function videosIn(dir: string): Promise<string[]> {
  const files = (await readdir(dir, { withFileTypes: true })).filter((f) => f.isFile() && VIDEO.includes(extname(f.name).slice(1).toLowerCase()))
  return files.map((f) => f.name).sort((a, b) => a.localeCompare(b, 'uk', { numeric: true })).map((n) => join(dir, n))
}

export async function readFolder(path: string): Promise<Folder> {
  const { saveDir, subsDir } = prefsOf(path)
  const episodes = (await videosIn(path)).map((video) => {
    const work = workOf(video, { saveDir, subsDir })
    return { path: video, work, translated: existsSync(work) }
  })
  return { path, saveDir, subsDir, episodes }
}

async function moveFile(from: string, to: string): Promise<void> {
  try {
    await rename(from, to)
  } catch (e) {
    // A rename cannot go to another disk.
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    try {
      await copyFile(from, to)
      await rm(from)
    } catch (error) {
      await rm(to, { force: true })
      throw error
    }
  }
}

/** All or nothing, "finish" included. */
async function moveWorks(works: [from: string, to: string][], finish: () => Promise<void>): Promise<void> {
  const done: typeof works = []
  try {
    for (const work of works) {
      for (const [from, to] of [work, ...projectMoves(...work)]) {
        await moveFile(from, to)
        done.push([from, to])
      }
    }
    await finish()
  } catch (e) {
    for (const [from, to] of done.reverse()) await moveFile(to, from)
    throw e
  }
}

export async function finishedAt(path: string, saveDir: string): Promise<string[]> {
  const old = prefsOf(path)
  const works = (await videosIn(path)).filter((v) => !existsSync(workOf(v, old)) && existsSync(workOf(v, { ...old, saveDir }))).map((v) => workOf(v, old))
  return [...new Set(works)]
}

async function planMoves(path: string, old: Prefs, next: Prefs): Promise<[from: string, to: string][]> {
  const videos = (await videosIn(path)).filter((v) => !isSame(workOf(v, old), workOf(v, next)))
  const rival = videos.map((v) => rivalOf(v, next) ?? (existsSync(workOf(v, old)) ? rivalOf(v, old) : undefined)).find(Boolean)
  if (rival) throw new Error(`Папку не змінено, бо в папці ${rival} є відео з такими самими назвами, і переклади потрапили б в одні файли. Виберіть іншу папку або перейменуйте відео.`)
  // "01.mkv" and "01.mp4" share one translation.
  const moves = [...new Map(videos.map((v) => [workOf(v, old).toLowerCase(), [workOf(v, old), workOf(v, next)] as [string, string]])).values()]
    .filter(([from]) => existsSync(from))
  const taken = moves.filter(([, to]) => existsSync(to)).map(([, to]) => basename(to))
  if (taken.length) throw new Error(`Папку не змінено, бо на новому місці вже є файли з такими назвами: ${taken.join(', ')}`)
  return moves
}

export async function setFolder(path: string, patch: Partial<Prefs>): Promise<Folder> {
  const old = prefsOf(path)
  const next = { ...old, ...patch }
  for (const key of ['saveDir', 'subsDir'] as const) if (next[key] && isSame(next[key], path)) next[key] = ''
  if (next.saveDir) await mkdir(next.saveDir, { recursive: true })
  await moveWorks(await planMoves(path, old, next), () =>
    writeSafe(prefsFile(), JSON.stringify([...readAll().filter((e) => !isSame(e.path, path)), { path, ...next }], null, 2)))
  return readFolder(path)
}
