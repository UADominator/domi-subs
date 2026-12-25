import { existsSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { dialog, ipcMain } from 'electron'
import type { ClipOptions, ExportOptions, FileKind, OpenedVideo, ToolResult } from '../shared/api'
import type { Fragment } from '../shared/fragment'
import { formatTime } from '../shared/time'
import { parseCsv, type Term, toCsv } from '../shared/glossary'
import { findBurnedText } from './burned'
import * as acp from './acp'
import * as claude from './claude'
import { cancelExport, exportClip, exportVideo } from './export'
import type { Settings } from '../shared/settings'
import { matrixOf, type OnProgress, probe, sourceQuality } from './ffmpeg'
import { readColors, readFrame } from './frame'
import { finishedAt, readFolder, setFolder, VIDEO, videoFor, workPath } from './folders'
import * as media from './media'
import { readBurned } from './ocr'
import { serve } from './protocol'
import { resetSettings, savePrompt, saveSettings, settings, systemPrompt } from './settings'
import * as spell from './spell'
import * as storage from './storage'
import { findTracks, openTrack } from './tracks'
import { cancelUpdate, checkUpdate, installUpdate } from './update'
import { sendToPage, window } from './window'

const PICK: Record<FileKind, string[]> = { project: [...VIDEO, 'ass'], video: VIDEO, track: ['ass', 'ssa', 'srt', 'vtt', ...VIDEO] }

async function withProgress<T>(label: string, cancellable: boolean, task: (onProgress: OnProgress) => Promise<T>, isRender = false): Promise<T> {
  const start = performance.now()
  let last: number | null = null
  const show = (percent: number | null): void => {
    last = percent
    sendToPage('progress', { label, percent, cancellable, elapsed: isRender ? performance.now() - start : undefined })
  }
  show(null)
  // ffmpeg reports no time before the first encoded frame, but the clock must run.
  const timer = isRender ? setInterval(() => show(last), 1000) : undefined
  try { return await task(show) } finally {
    clearInterval(timer)
    sendToPage('progress', null)
  }
}

const openVideo = (path: string): Promise<OpenedVideo> => withProgress('Відкриття відео', false, async (onProgress) => {
  const p = await probe(path)
  const glossaryPath = join(dirname(path), settings().files.glossary)
  const [found, fontFiles, preview, glossary] = await Promise.all([
    findTracks(path, p, () => sendToPage('progress', { label: 'Розпізнавання субтитрів із зображень', percent: null, cancellable: false })), media.fonts(path, p), media.preview(path, p, onProgress), storage.readIfExists(glossaryPath)
  ])
  return {
    path, quality: sourceQuality(p), matrix: matrixOf(p), duration: p.duration, fps: p.fps, chapters: p.chapters,
    previewUrl: serve(preview), fontUrls: fontFiles.map(serve),
    tracks: found.tracks, sourceTrack: found.source,
    glossaryPath, glossary: glossary === null ? [] : parseCsv(glossary)
  }
})

async function askSavePath(suggested: string, extension: string): Promise<string | null> {
  const r = await dialog.showSaveDialog(window(), {
    defaultPath: suggested, filters: [{ name: extension.toUpperCase(), extensions: [extension] }]
  })
  return r.canceled ? null : r.filePath
}

async function exportTo(o: ExportOptions): Promise<string | null> {
  const base = o.video.slice(0, -extname(o.video).length) + settings().export.nameSuffix
  const extension = o.mode === 'burn' ? 'mp4' : 'mkv'
  const out = await askSavePath(`${base}.${extension}`, extension)
  if (!out) return null
  const done = await withProgress(`Експорт: ${basename(out)}`, true, (onProgress) => exportVideo(o, out, onProgress), true)
  return done ? out : null
}

async function exportClipTo(o: ClipOptions): Promise<string | null> {
  const time = formatTime(o.start).replaceAll(':', '-')
  const out = await askSavePath(`${o.video.slice(0, -extname(o.video).length)} кліп ${time}.mp4`, 'mp4')
  if (!out) return null
  const done = await withProgress(`Кліп: ${basename(out)}`, true, (onProgress) => exportClip(o, out, onProgress), true)
  return done ? out : null
}

/** The last file in the command line that the app can open. */
export function fileFrom(argv: string[], folder: string): string | null {
  const paths = argv.slice(1).map((a) => resolve(folder, a))
  return paths.findLast((p) => PICK.project.includes(extname(p).slice(1).toLowerCase()) && existsSync(p)) ?? null
}

let isPageReady = false
let waitingFile: string | null = null
/** A page that still loads asks for the file later. */
export function openInPage(file: string): void {
  if (isPageReady) sendToPage('openFile', file)
  else waitingFile = file
}

const pendingTools = new Map<number, { resolve: (r: ToolResult) => void; reject: (e: Error) => void }>()
let lastTool = 0
/** The document lives in the page, so the page runs the tools. */
const callTool = (name: string, args: unknown): Promise<ToolResult> => new Promise((resolve, reject) => {
  pendingTools.set(++lastTool, { resolve, reject })
  sendToPage('tool', lastTool, name, args)
})

const handlers: Record<string, (...args: any[]) => unknown> = {
  saveSettings: (s: Settings) => { saveSettings(s); acp.endUnused(); sendToPage('settings', settings()) },
  resetSettings: () => { resetSettings(); acp.endUnused(); sendToPage('settings', settings()) },
  prompt: systemPrompt,
  savePrompt,
  pickFolder: async (near?: string) => {
    const r = await dialog.showOpenDialog(window(), { defaultPath: near, properties: ['openDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  },
  startupFile: (last: string | null) => {
    isPageReady = true
    const file = waitingFile ?? fileFrom(process.argv, process.cwd()) ?? last
    return file && existsSync(file) ? resolve(file) : null
  },
  pick: async (kind: FileKind, near?: string | null) => {
    const r = await dialog.showOpenDialog(window(), {
      defaultPath: near ?? undefined, properties: ['openFile'], filters: [{ name: 'Підтримувані файли', extensions: PICK[kind] }]
    })
    return r.canceled ? null : r.filePaths[0]
  },
  openVideo,
  videoFor,
  workPath,
  folder: readFolder,
  finishedAt,
  setFolder,
  readAss: storage.readIfExists,
  openTrack,
  makeProxy: (path: string) => withProgress('Підготовка відео до перегляду', false, async (onProgress) =>
    serve(await media.proxy(path, await probe(path), onProgress))),
  peaks: media.peaks,
  catchText: async (path: string, time: number, x: number, y: number) => {
    const found = await findBurnedText(path, time, x, y)
    if (!found) return null
    const { source, ocr } = settings()
    const language = source.languages.map((l) => ocr.languages[l]).find(Boolean)
    return { start: found.start, end: found.end, text: language ? await readBurned(found, language) : '' }
  },
  frame: readFrame,
  colors: readColors,

  saveAss: storage.writeSafe,
  backup: storage.backup,
  openBackups: storage.openBackups,
  exportAss: async (suggested: string, text: string) => {
    const out = await askSavePath(suggested, 'ass')
    if (out) await storage.writeSafe(out, text)
    return out
  },
  saveGlossary: (path: string, terms: Term[]) => storage.writeSafe(path, toCsv(terms)),
  loadProject: storage.loadProject,
  saveProject: storage.saveProject,

  library: storage.library,
  saveFragment: (f: Fragment, keepsOld?: boolean) => storage.saveFragment(f, keepsOld),
  deleteFragment: storage.deleteFragment,
  openLibrary: storage.openLibrary,

  savedStyles: storage.savedStyles,
  saveStyles: storage.saveStyles,

  exportVideo: exportTo,
  exportClip: exportClipTo,
  cancelExport: () => { cancelExport(); cancelUpdate() },

  checkUpdate,
  installUpdate: () => withProgress('Завантаження оновлення', true, installUpdate),

  suggest: spell.suggest,
  addWord: async (word: string) => { await spell.addWord(word); sendToPage('spellReady') },

  chatSend: (text: string, session: string | null) => (settings().agent.kind === 'claude' ? claude : acp).send(text, session, (e) => sendToPage('chat', e), callTool),
  chatStop: () => { claude.stop(); acp.stop() }
}

export function registerIpc(): void {
  for (const [name, handler] of Object.entries(handlers)) ipcMain.handle(name, (_e, ...args) => handler(...args))
  ipcMain.on('settings', (e) => { e.returnValue = settings() })
  ipcMain.on('isBadWord', (e, word: string) => { e.returnValue = spell.isBadWord(word) })
  ipcMain.on('toolResult', (_e, id: number, error: string | null, result: ToolResult) => {
    const call = pendingTools.get(id)
    pendingTools.delete(id)
    if (error === null) call?.resolve(result)
    else call?.reject(new Error(error))
  })
}
