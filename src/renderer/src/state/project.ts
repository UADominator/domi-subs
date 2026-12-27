import type { Folder, OpenedVideo } from '../../../shared/api'
import { asOriginal, type Doc, emptyDoc, idsOf, type LineIds, parseAss, serializeAss, withIds, withMatrix } from '../../../shared/document'
import type { Term } from '../../../shared/glossary'
import { segmentsFromChapters } from '../../../shared/segments'
import { visible } from '../../../shared/tags'
import { readTrack, type Track } from '../../../shared/tracks'
import type { Transcript } from '../../../shared/transcripts'
import { chat, type ChatState, endChat } from './chat'
import { edit, editor, loadDoc, select } from './editor'
import { layout, openTab } from './layout'
import { fail, notify } from './notice'
import { player } from './player'
import { settings } from './settings'
import { createStore } from './store'
import { transcripts } from './transcripts'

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
/** The root of a disk keeps its slash: "E:" alone means another place. */
export const folderOf = (path: string): string => path.replace(/[\\/][^\\/]*$/, '').replace(/^[a-z]:$/i, '$&\\')

let savedDoc: Doc = editor.get().doc
let savedTerms: Term[] = []
let savedSession = ''
/** The lines are, or were, in the translation file. */
let hasFile = false
/** Grows with each opened episode: a save that is still running belongs to the old one. */
let opened = 0
let timer: ReturnType<typeof setTimeout> | undefined

/** What we remember about an episode besides the subtitles. */
interface Session { active: number; time: number; added: string[]; shown: string[]; chat: ChatState; ids: LineIds; track?: string; heard?: Transcript[] }

const isSaved = (): boolean => editor.get().doc === savedDoc && project.get().terms === savedTerms

function currentSession(): Session {
  const { doc, active } = editor.get()
  const { tracks, shown } = project.get()
  return {
    active: doc.lines.findIndex((l) => l.id === active), time: player.time(),
    added: tracks.flatMap((t) => t.path ?? []), shown, chat: { ...chat.get(), busy: false }, ids: idsOf(doc), track: doc.track, heard: transcripts.get().items
  }
}

/** One after another: no save writes to a place that the files leave. */
let queue: Promise<unknown> = Promise.resolve()
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const job = queue.then(task)
  queue = job.catch(() => {})
  return job
}

/** Throws when the disk refuses: the caller must not lose the work. */
export const save = (): Promise<void> => inTurn(write)

async function write(): Promise<void> {
  clearTimeout(timer)
  const { path, terms, video } = project.get()
  if (!path) return
  const { doc } = editor.get()
  const session = currentSession()
  const sessionText = JSON.stringify(session)
  const episode = opened
  const isOpen = (): boolean => episode === opened
  try {
    if (doc !== savedDoc) {
      await window.api.saveAss(path, serializeAss(doc))
      if (isOpen()) hasFile = true
    }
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

/** No video, no matrix: a guess would stay in the file. */
export const withVideoMatrix = (doc: Doc, video: OpenedVideo | null): Doc => (video ? withMatrix(doc, video.matrix) : doc)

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

  const videoPath = isAss ? (await window.api.videoFor(file)) ?? (await window.api.pick('video')) : file
  const video = videoPath ? await window.api.openVideo(videoPath) : null
  if (await isLate()) return false
  const path = await window.api.workPath(file, videoPath)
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
  doc = withVideoMatrix(doc, video)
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
    messages: [], session: null, agent: undefined, ...(now.path === path ? chat.get() : session?.chat), busy: false, ...(isEdited || known ? {} : { session: null })
  })
  if (now.path !== path) transcripts.set({ items: session?.heard ?? [] })
  savedDoc = doc
  savedTerms = terms
  hasFile = isWorkFile || isEdited
  project.set({
    video, path, saving: 'saved', terms, tracks,
    shown: session?.shown ?? tracks.filter((t) => t.id !== video?.sourceTrack).map((t) => t.id)
  })
  if (video) layout.set({ folder: folderOf(video.path) })
  layout.set({ lastFile: file, recent: [file, ...layout.get().recent.filter((f) => f !== file)].slice(0, MAX_RECENT) })
  if (source === null) {
    notify('У відео немає субтитрів. Додайте файл через меню «Порівняти» або створіть нові рядки.', true)
  }
  return true
}

export async function chooseFolder(): Promise<void> {
  const folder = await window.api.pickFolder(layout.get().folder ?? undefined)
  if (!folder) return
  layout.set({ folder })
  openTab('episodes')
}

/** The disk ignores the case of names. */
const isSame = (a: string, b: string | null): boolean => a.toLowerCase() === b?.toLowerCase()

/** After a move: the recent files and later saves go to the new place. */
function relocate(old: Folder, next: Folder): void {
  const { path } = project.get()
  const moves = old.episodes.filter((e) => e.translated || isSame(e.work, path))
    .map((e) => ({ from: e.work, to: next.episodes.find((n) => n.path === e.path)?.work ?? e.work }))
  const move = (file: string): string => moves.find((m) => isSame(m.from, file))?.to ?? file
  const { lastFile, recent } = layout.get()
  layout.set({ lastFile: lastFile && move(lastFile), recent: recent.map(move) })
  if (!path || isSame(move(path), path)) return
  project.set({ path: move(path) })
  // The old file can be on a disk that is not connected: writes the text again.
  if (hasFile) savedDoc = emptyDoc()
  savedSession = ''
}

/** null when the user changed their mind. */
export async function changeFolder(path: string, patch: Partial<Pick<Folder, 'saveDir' | 'subsDir'>>): Promise<Folder | null> {
  const error: unknown = await save().then(() => null, (e) => e)
  // Another folder for translations helps when the old one refuses files.
  if (error && patch.saveDir === undefined) throw error
  const old = await window.api.folder(path)
  const works = old.episodes.filter((e) => e.translated).length
  const finished = patch.saveDir === undefined ? [] : await window.api.finishedAt(path, patch.saveDir)
  const isFinished = (work: string | null): boolean => finished.some((f) => isSame(f, work))
  const { path: current } = project.get()
  // The text in the editor has no file at the old place: it would be lost.
  if (current && isFinished(current) && (hasFile || !isSaved())) {
    throw new Error(`Папку не змінено, бо на новому місці вже є файл ${fileName(current)}, і він замінив би відкритий переклад.`)
  }
  const effects = [
    works && `Наявні переклади (${works}) буде перенесено на нове місце.`,
    finished.length && `На новому місці вже є файли з назвами цих серій: ${finished.map(fileName).join(', ')}. Їх буде відкрито як переклади цього серіалу.`
  ].filter(Boolean)
  if (effects.length && !confirm(`${effects.join(' ')} Продовжити?`)) {
    if (error) fail(error)
    return null
  }
  const next = await inTurn(async () => {
    const changed = await window.api.setFolder(path, patch)
    // An open episode that gets a finished translation keeps its old path: no save replaces that file.
    relocate({ ...old, episodes: old.episodes.filter((e) => !isFinished(e.work)) }, changed)
    return changed
  })
  const now = project.get()
  const replaced = old.episodes.find((e) => isFinished(e.work) && isSame(e.work, now.path))
  if (replaced) {
    await open(now.video?.path ?? replaced.path)
    return next
  }
  const episode = next.episodes.find((e) => isSame(e.work, now.path))
  // Untranslated lines from an opened .ass stay: the video would bring other ones.
  const canReopen = episode?.translated || !/\.ass$/i.test(layout.get().lastFile ?? '')
  if (patch.subsDir !== undefined && episode && now.video && canReopen) await open(now.video.path)
  // The folder is changed already: an error here is only shown.
  else await save().catch(fail)
  return next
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

/** Began from another track: their styles are not a change of the user. */
export const restarted = new WeakSet<Doc>()

/** Undo brings the old lines back. */
export function translateFrom(track: Track): void {
  const { segments } = editor.get().doc
  const doc = { ...withVideoMatrix(asOriginal(parseAss(track.source)), project.get().video), segments, track: track.id }
  restarted.add(doc)
  edit(() => doc)
  select(editor.get().doc.lines.slice(0, 1))
}

export const setTerms = (terms: Term[]): void => { project.set({ terms }); scheduleSave() }
