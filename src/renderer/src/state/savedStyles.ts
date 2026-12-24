import type { Doc } from '../../../shared/document'
import { getStyles, playRes, type SavedStyle } from '../../../shared/styles'
import { editor } from './editor'
import { layout } from './layout'
import { fail } from './notice'
import { folderOf, project, restarted } from './project'
import { createStore } from './store'

const WRITE_DELAY_MS = 500

/** "isReady" stops a write before the file was read. */
export const savedStyles = createStore<{ list: SavedStyle[]; isReady: boolean }>({ list: [], isReady: false })

let timer: ReturnType<typeof setTimeout> | undefined
let isWritten = true

export async function flushStyles(): Promise<void> {
  clearTimeout(timer)
  if (isWritten) return
  isWritten = true
  try { await window.api.saveStyles(savedStyles.get().list) } catch (e) { isWritten = false; throw e }
}

function setList(list: SavedStyle[]): void {
  if (!savedStyles.get().isReady) return
  savedStyles.set({ list })
  isWritten = false
  clearTimeout(timer)
  timer = setTimeout(() => flushStyles().catch(fail), WRITE_DELAY_MS)
}

export function seriesFolder(): string | null {
  const { video, path } = project.get()
  const file = video?.path ?? path
  return file && folderOf(file)
}

const isStyle = (s: SavedStyle, folder: string | null, name: string): boolean => s.folder === folder && s.style.name === name

const savedOf = (name: string): SavedStyle | null => savedStyles.get().list.find((s) => isStyle(s, seriesFolder(), name)) ?? null

/** null takes the style away. */
function putSaved(name: string, next: SavedStyle | null): void {
  const { list } = savedStyles.get()
  const old = savedOf(name)
  if (JSON.stringify(old) === JSON.stringify(next)) return
  if (!next) setList(list.filter((s) => s !== old))
  else setList(old ? list.with(list.indexOf(old), next) : [...list, next])
}

export function saveStyle(name: string): void {
  const folder = seriesFolder()
  const { head } = editor.get().doc
  const style = getStyles(head).find((s) => s.name === name)
  if (folder && style) putSaved(name, { folder, height: playRes(head).height, style })
}

/**
 * The styles that the user changed in the open episode. Undo changes them too: they are followed in the document.
 * The value is what the list has while the document has no such style.
 */
type Followed = Map<string, SavedStyle | null>
let followed: Followed = new Map()
/** Undo and redo bring back an old document with its followed styles. */
const followedIn = new WeakMap<Doc, Followed>()
/** Every map of the open episode. */
let episode: Followed[] = [followed]

function followDoc(): void {
  const { doc, past, future } = editor.get()
  const known = followedIn.get(doc)
  // No history = just opened: its styles are not a change of the user.
  const isOpened = !known && !past.length && !future.length
  if (isOpened) episode = []
  if (known) followed = known
  else if (isOpened || restarted.has(doc)) episode.push(followed = new Map())
  followedIn.set(doc, followed)
}

export function deleteSaved(saved: SavedStyle): void {
  if (saved.folder === seriesFolder()) episode.forEach((f) => f.delete(saved.style.name))
  setList(savedStyles.get().list.filter((s) => s !== saved))
}

function saveFollowed(): void {
  const names = new Set(getStyles(editor.get().doc.head).map((s) => s.name))
  followed.forEach((other, name) => (names.has(name) ? saveStyle(name) : putSaved(name, other)))
}

/** Call it right after the edit. */
export function followStyle(name: string, oldName?: string): void {
  if (!layout.get().autoSaveStyles) return
  const before = editor.get().past.at(-1)
  const isNew = !!before && !getStyles(before.head).some((s) => s.name === name)
  if (!followed.has(name)) followed.set(name, isNew ? savedOf(name) : null)
  if (oldName !== undefined && !followed.has(oldName) && savedOf(oldName)) followed.set(oldName, null)
  saveFollowed()
}

export function startStyles(): void {
  window.api.savedStyles().then((list) => savedStyles.set({ list, isReady: true })).catch(fail)
  let { head } = editor.get().doc
  editor.subscribe(() => {
    followDoc()
    const { doc } = editor.get()
    if (doc.head === head) return
    head = doc.head
    if (layout.get().autoSaveStyles) saveFollowed()
  })
}
