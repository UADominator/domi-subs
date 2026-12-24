import type { OpenedVideo } from '../../../shared/api'
import { asOriginal, type Doc, emptyDoc, idsOf, type LineIds, parseAss, serializeAss, withIds } from '../../../shared/document'
import type { Term } from '../../../shared/glossary'
import { segmentsFromChapters } from '../../../shared/segments'
import { visible } from '../../../shared/tags'
import { readTrack, type Track } from '../../../shared/tracks'
import { chat, type ChatState, endChat } from './chat'
import { edit, editor, loadDoc, select } from './editor'
import { layout } from './layout'
import { fail, notify } from './notice'
import { player } from './player'
import { settings } from './settings'
import { createStore } from './store'

export interface ProjectState {
  video: OpenedVideo | null
  /** Where the translation is saved. null when nothing is open. */
  path: string | null
  saving: 'saved' | 'waiting' | 'error'
  terms: Term[]
  tracks: Track[]
  /** Tracks shown next to the original. */
  shown: string[]
  /** Grows when the dictionary changes: the checks run again. */
  dictionary: number
}

export const project = createStore<ProjectState>({
  video: null, path: null, saving: 'saved', terms: [], tracks: [], shown: [], dictionary: 0
})
window.api.onSpellReady(() => project.set({ dictionary: project.get().dictionary + 1 }))

export const fileName = (path: string): string => path.split(/[\\/]/).pop()!
const withoutExtension = (path: string): string => path.replace(/\.[^.\\/]+$/, '')

let savedDoc: Doc = editor.get().doc
let savedTerms: Term[] = []
let savedSession = ''
/** Grows with each opened episode: a save that is still running belongs to the old one. */
let opened = 0
let timer: ReturnType<typeof setTimeout> | undefined

/** What we remember about an episode besides the subtitles. */
interface Session { active: number; time: number; added: string[]; shown: string[]; chat: ChatState; ids: LineIds; track?: string }

const isSaved = (): boolean => editor.get().doc === savedDoc && project.get().terms === savedTerms

function currentSession(): Session {
  const { doc, active } = editor.get()
  const { tracks, shown } = project.get()
  return {
    active: doc.lines.findIndex((l) => l.id === active), time: player.time(),
    added: tracks.flatMap((t) => t.path ?? []), shown, chat: { ...chat.get(), busy: false }, ids: idsOf(doc), track: doc.track
  }
}

/** Throws when the disk refuses: the caller must not lose the work. */
export async function save(): Promise<void> {
  clearTimeout(timer)
  const { path, terms, video } = project.get()
  if (!path) return
  const { doc } = editor.get()
  const session = currentSession()
  const sessionText = JSON.stringify(session)
  const episode = opened
  const isOpen = (): boolean => episode === opened
  try {
    if (doc !== savedDoc) await window.api.saveAss(path, serializeAss(doc))
    if (isOpen()) savedDoc = doc
    if (isOpen() && terms !== savedTerms && video) await window.api.saveGlossary(video.glossaryPath, terms.filter((t) => t.en || t.uk))
    if (isOpen()) savedTerms = terms
    if (isOpen() && sessionText !== savedSession) {
      await window.api.saveProject(path, session)
      if (isOpen()) savedSession = sessionText
    }
  } catch (e) {
    if (isOpen()) project.set({ saving: 'error' })
    throw e
  }
  if (!isOpen()) return
  project.set({ saving: isSaved() ? 'saved' : 'waiting' })
  // An undo back to the last saved text can come while this save runs.
  scheduleSave()
}

export function scheduleSave(): void {
  if (!project.get().path || isSaved()) return
  if (project.get().saving !== 'waiting') project.set({ saving: 'waiting' })
  clearTimeout(timer)
  timer = setTimeout(() => save().catch(fail), settings().files.autosaveDelayMs)
}

const MAX_RECENT = 10

const isTranslation = (doc: Doc): boolean =>
  doc.lines.some((l) => l.orig !== null) ||
  doc.lines.filter((l) => /[а-яіїєґ]/i.test(visible(l.text))).length > doc.lines.length / 3

const readSource = (text: string): Doc => {
  const doc = parseAss(text)
  return isTranslation(doc) ? doc : asOriginal(doc)
}

async function restoreTracks(video: OpenedVideo | null, added: string[]): Promise<Track[]> {
  const extra = await Promise.all(added.map((p) => window.api.openTrack(p).then(readTrack).catch(() => null)))
  return [...(video?.tracks ?? []).map(readTrack), ...extra.filter((t) => t !== null)]
}

/** In order. true = the file is open, false = it failed or a later one took its place. */
const openings: Promise<boolean>[] = []

export async function open(file: string): Promise<void> {
  const job = load(file, openings.length)
  openings.push(job.catch(() => false))
  await job
}

async function load(file: string, opening: number): Promise<boolean> {
  /** A later file that cannot be opened does not count. */
  const isLate = async (): Promise<boolean> => {
    for (let i = opening + 1; i < openings.length; i++) if (await openings[i]) return true
    return false
  }
  const before = { doc: editor.get().doc, terms: project.get().terms }
  await save()
  const { workSuffix } = settings().files
  const isAss = /\.ass$/i.test(file)
  const isWork = file.endsWith(workSuffix)
  const path = isWork ? file : withoutExtension(file) + workSuffix

  const videoPath = isAss ? (await window.api.videoFor(file)) ?? (await window.api.pick('video')) : file
  const video = videoPath ? await window.api.openVideo(videoPath) : null
  if (await isLate()) return false
  const saved = await window.api.readAss(path)
  if (saved !== null) await window.api.backup(path)

  let source = isAss && !isWork ? await window.api.readAss(file) : null
  const startsAgain = saved !== null && source !== null && !confirm('Для цієї серії вже є переклад. Продовжити роботу з ним?')
  if (saved !== null && !startsAgain) source = null
  const isWorkFile = source === null && saved !== null
  source ??= saved
  const videoTrack = source === null ? video?.tracks.find((t) => t.id === video.sourceTrack) : undefined
  source ??= videoTrack?.text ?? null
  const session = (await window.api.loadProject(path)) as Partial<Session> | null
  let doc = source === null ? emptyDoc() : isWorkFile ? { ...parseAss(source), track: session?.track } : { ...readSource(source), track: videoTrack?.id }
  // An episode that was open before has no songs only when the user removed them.
  if (!doc.segments.length && video && !(isWorkFile && session)) doc = { ...doc, segments: segmentsFromChapters(video.chapters, settings().segments) }

  const tracks = await restoreTracks(video, session?.added ?? [])
  if (await isLate()) return false

  // The old episode stays open during the loading: its last changes are saved now. Nothing may wait after this.
  do {
    await endChat()
    await save()
    if (await isLate()) return false
  } while (chat.get().busy || (project.get().path && !isSaved()))
  const now = project.get()
  /** The user changed the same episode while it opened again. */
  const isEdited = now.path === path && !startsAgain && editor.get().doc !== before.doc
  const known = withIds(doc, session?.ids)
  doc = isEdited ? editor.get().doc : known ?? doc
  const hasNewTerms = !!video && now.video?.glossaryPath === video.glossaryPath && now.terms !== before.terms
  const terms = hasNewTerms ? now.terms : video?.glossary ?? []
  opened++
  player.fps = video?.fps ?? player.fps
  player.resumeAt = session?.time ?? 0
  if (!isEdited) {
    loadDoc(doc)
    if (session?.active && doc.lines[session.active]) select([doc.lines[session.active]])
  }
  // Claude remembers the ids of the lines: when they differ, it starts from the beginning.
  chat.set({
    messages: [], session: null, ...(now.path === path ? chat.get() : session?.chat), busy: false, ...(isEdited || known ? {} : { session: null })
  })
  savedDoc = doc
  savedTerms = terms
  project.set({
    video, path, saving: 'saved', terms, tracks,
    shown: session?.shown ?? tracks.filter((t) => t.id !== video?.sourceTrack).map((t) => t.id)
  })
  layout.set({ lastFile: file, recent: [file, ...layout.get().recent.filter((f) => f !== file)].slice(0, MAX_RECENT) })
  if (source === null) {
    notify('У відео немає субтитрів. Додайте файл через меню «Порівняти» або створіть нові рядки.', true)
  }
  return true
}

export async function addTrack(): Promise<void> {
  const path = await window.api.pick('track', project.get().video?.path)
  if (!path) return
  const track = readTrack(await window.api.openTrack(path))
  const { tracks, shown } = project.get()
  project.set({ tracks: [...tracks.filter((t) => t.id !== track.id), track], shown: [...new Set([...shown, track.id])] })
}

export const toggleTrack = (id: string): void => {
  const { shown } = project.get()
  project.set({ shown: shown.includes(id) ? shown.filter((x) => x !== id) : [...shown, id] })
}

/** Undo brings the old lines back. */
export function translateFrom(track: Track): void {
  const { segments } = editor.get().doc
  edit(() => ({ ...asOriginal(parseAss(track.source)), segments, track: track.id }))
  select(editor.get().doc.lines.slice(0, 1))
}

export const setTerms = (terms: Term[]): void => { project.set({ terms }); scheduleSave() }
