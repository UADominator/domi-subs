import { type Doc, emptyDoc, insertLines, type Line, newLine, plainText, shownText, type Status, withPlainText } from '../../../shared/document'
import { fitsFrame, type Fragment, insertFragment, makeFragment, parseFragment } from '../../../shared/fragment'
import { inSegment, setSegment } from '../../../shared/segments'
import { type Group, groupLines, mergeFrames, sameTiming } from '../../../shared/signs'
import { getStyles } from '../../../shared/styles'
import { fromPlain, knownPlaceholders, mapText, splitPrefix, visible } from '../../../shared/tags'
import { notify } from './notice'
import { player } from './player'
import { settings } from './settings'
import { createStore } from './store'

const UNDO_STEPS = 200
const TYPING_PAUSE_MS = 1000
export const MIN_LENGTH_MS = 50

export interface EditorState {
  doc: Doc
  selected: Set<number>
  active: number | null
  past: Doc[]
  future: Doc[]
}

const cleanState = (doc: Doc): EditorState => {
  const first = doc.lines[0]?.id
  return { doc, active: first ?? null, selected: new Set(first === undefined ? [] : [first]), past: [], future: [] }
}

export const editor = createStore<EditorState>(cleanState(emptyDoc()))
export const loadDoc = (doc: Doc): void => editor.set(cleanState(doc))

let lastKey = ''
let lastEdit = 0

/** Edits with the same key in a row are one undo step. */
export function edit(change: (doc: Doc) => Doc, key = ''): void {
  const { doc, past } = editor.get()
  const next = change(doc)
  if (next === doc) return
  const joins = key !== '' && key === lastKey && Date.now() - lastEdit < TYPING_PAUSE_MS
  lastKey = key
  lastEdit = Date.now()
  editor.set({ doc: next, past: joins ? past : [...past.slice(1 - UNDO_STEPS), doc], future: [] })
}

/** The active line can be gone: the line at its place becomes active. */
function restoreSelection(old: Doc): void {
  const { doc, active, selected } = editor.get()
  if (active === null && old.lines.length) return
  const left = doc.lines.filter((l) => selected.has(l.id))
  if (left.some((l) => l.id === active)) { editor.set({ selected: new Set(left.map((l) => l.id)) }); return }
  const ids = new Set(doc.lines.map((l) => l.id))
  const at = old.lines.slice(0, Math.max(0, old.lines.findIndex((l) => l.id === active))).filter((l) => ids.has(l.id)).length
  const line = doc.lines[Math.min(at, doc.lines.length - 1)]
  select(line ? groupOf(line.id)!.lines : [])
}

export function undo(): void {
  const { doc, past, future } = editor.get()
  if (!past.length) return
  lastKey = ''
  editor.set({ doc: past.at(-1)!, past: past.slice(0, -1), future: [...future, doc] })
  restoreSelection(doc)
}

export function redo(): void {
  const { doc, past, future } = editor.get()
  if (!future.length) return
  lastKey = ''
  editor.set({ doc: future.at(-1)!, future: future.slice(0, -1), past: [...past, doc] })
  restoreSelection(doc)
}

/** The selection stays, except for lines that are gone. */
export function editInBackground(change: (doc: Doc) => Doc): void {
  const { doc } = editor.get()
  edit(change)
  restoreSelection(doc)
}

export function editLines(lines: Iterable<Line>, change: (l: Line) => Line, key = ''): void {
  const ids = new Set([...lines].map((l) => l.id))
  if (ids.size) edit((doc) => ({ ...doc, lines: doc.lines.map((l) => (ids.has(l.id) ? change(l) : l)) }), key)
}

let groupsOf: { lines: Line[]; gap: number; groups: Group[]; byLine: Map<number, Group> } | null = null

function grouping(): NonNullable<typeof groupsOf> {
  const { lines } = editor.get().doc
  const gap = settings().signs.gapMs
  if (groupsOf?.lines !== lines || groupsOf.gap !== gap) {
    const groups = groupLines(lines, gap)
    groupsOf = { lines, gap, groups, byLine: new Map(groups.flatMap((g) => g.lines.map((l) => [l.id, g]))) }
  }
  return groupsOf
}
export const groups = (): Group[] => grouping().groups
export const groupOf = (id: number): Group | undefined => grouping().byLine.get(id)

export const activeLine = (): Line | undefined => {
  const { doc, active } = editor.get()
  return doc.lines.find((l) => l.id === active)
}
export const selectedLines = (): Line[] => {
  const { doc, selected } = editor.get()
  return doc.lines.filter((l) => selected.has(l.id))
}
/** The selected part of the active group. */
export function targetLines(): Line[] {
  const { active, selected } = editor.get()
  return (active === null ? undefined : groupOf(active))?.lines.filter((l) => selected.has(l.id)) ?? []
}

export function select(lines: Line[], seek = false): void {
  editor.set({ active: lines[0]?.id ?? null, selected: new Set(lines.map((l) => l.id)) })
  if (seek && lines[0]) player.seekInto(lines[0].start)
}

/** The active line is always a part of the selection: the text field edits the selected lines. */
export function setSelection(ids: Set<number>, active = editor.get().active): void {
  if (!ids.size) return
  const isIn = active !== null && ids.has(active)
  editor.set({ selected: ids, active: isIn ? active : editor.get().doc.lines.find((l) => ids.has(l.id))?.id ?? null })
}

export function toggleSelection(lines: Line[]): void {
  const { active, selected } = editor.get()
  const next = new Set(selected)
  const add = !lines.every((l) => next.has(l.id))
  lines.forEach((l) => (add ? next.add(l.id) : next.delete(l.id)))
  setSelection(next, add ? lines[0].id : active)
}

export function setText(text: string): void {
  const lines = targetLines()
  // A line the user wrote needs no review. A changed AI line keeps its status until the user approves it.
  editLines(lines, (l) => { const next = withPlainText(l, text); return { ...next, status: text ? l.status || 'ok' : '' } }, `text${lines[0]?.id}`)
}

/** The formatting tags stay. Another episode can be open already: the originals must be the same. */
export function setOriginal(lines: Line[], text: string): void {
  const before = new Map(lines.map((l) => [l.id, l.orig]))
  editLines(editor.get().doc.lines.filter((l) => l.orig !== null && l.orig === before.get(l.id)), (l) =>
    ({ ...l, orig: fromPlain(text, l.orig!, splitPrefix(l.orig!)[0]) }))
}

export const setStatus = (status: Status): void =>
  editLines(selectedLines(), (l) => (l.comment ? l : { ...l, status, text: l.text || (status === 'ok' ? shownText(l) : '') }))

export const keepOriginal = (): void =>
  editLines(selectedLines(), (l) => (l.orig === null ? l : { ...l, text: l.orig, status: 'ok' }))

/** Same original, another translation. */
export function identicalLines(line: Line): Line[] {
  if (line.orig === null || !line.text) return []
  const original = visible(line.orig)
  const skip = new Set(groupOf(line.id)?.lines.map((l) => l.id))
  return !original ? [] : editor.get().doc.lines.filter((l) =>
    !skip.has(l.id) && l.orig !== null && visible(l.orig) === original && visible(l.text) !== visible(line.text))
}

export const copyTextTo = (line: Line, lines: Line[]): void =>
  editLines(lines, (l) => ({ ...withPlainText(l, knownPlaceholders(plainText(line), l.orig ?? l.text)), status: line.status }))

/** A match never goes over a tag or a line break. */
function count(text: string, find: string): number {
  let found = 0
  mapText(text, (part) => { found += part.split(find).length - 1; return part })
  return found
}
export const countMatches = (lines: Line[], find: string): number =>
  find ? lines.reduce((n, l) => n + (l.comment ? 0 : count(shownText(l), find)), 0) : 0

/** Works on the shown text: it also translates signs that have no translation yet. */
export const replaceText = (lines: Line[], find: string, to: string): void =>
  editLines(lines.filter((l) => !l.comment && count(shownText(l), find)), (l) => {
    const text = mapText(shownText(l), (part) => part.replaceAll(find, to))
    const isWhole = visible(shownText(l)) === find
    return { ...l, text, status: l.status || (isWhole ? 'ok' : 'doubt') }
  })

export const shiftLines = (lines: Line[], by: number): void => {
  const step = Math.max(by, -Math.min(...lines.map((l) => l.start)))
  if (step) editLines(lines, (l) => ({ ...l, start: l.start + step, end: l.end + step }))
}

/** Frames of a sign keep their lengths: the whole sign moves. */
export function setStart(ms: number): void {
  const lines = targetLines()
  if (!lines.length) return
  if (!sameTiming(lines)) shiftLines(lines, ms - Math.min(...lines.map((l) => l.start)))
  else editLines(lines, (l) => ({ ...l, start: Math.max(0, ms), end: Math.max(l.end, ms + MIN_LENGTH_MS) }))
}
export function setEnd(ms: number): void {
  const lines = targetLines()
  if (lines.length && sameTiming(lines)) editLines(lines, (l) => ({ ...l, end: Math.max(ms, l.start + MIN_LENGTH_MS) }))
}

export const markSegment = (name: string, patch: { start?: number; end?: number }): void => edit((doc) => {
  const old = doc.segments.find((s) => s.name === name)
  const start = Math.round(patch.start ?? old?.start ?? player.time())
  const length = settings().segments.songSeconds * 1000
  const end = Math.round(patch.end ?? old?.end ?? start + length)
  return setSegment(doc, { name, start, end: end > start ? end : start + length })
})

export const removeSegment = (name: string): void =>
  edit((doc) => ({ ...doc, segments: doc.segments.filter((s) => s.name !== name) }))

export function insertAndSelect(added: Line[], change: (doc: Doc) => Doc = (doc) => doc): void {
  edit((doc) => { const next = change(doc); return { ...next, lines: insertLines(next.lines, added) } })
  select(added)
}

export function addLine(): void {
  const start = player.frameStart()
  const near = activeLine()
  const styles = getStyles(editor.get().doc.head).map((s) => s.name)
  const standard = styles.includes('Default') ? 'Default' : styles[0] ?? 'Default'
  const line = newLine({ start, end: start + 2000, style: near?.style ?? standard, layer: near?.layer ?? '0' })
  insertAndSelect([line])
}

/** A second click on a subtitle finds the line that is already there. */
export function addCaught({ start, end, text }: { start: number; end: number; text: string }): void {
  const known = editor.get().doc.lines.find((l) => !l.comment && Math.abs(l.start - start) < MIN_LENGTH_MS && Math.abs(l.end - end) < MIN_LENGTH_MS)
  const line = known ?? newLine({ start, end, orig: text || null })
  if (!known) edit((doc) => ({ ...doc, lines: insertLines(doc.lines, [line]) }))
  select([line])
}

export function deleteSelected(): void {
  const { doc, selected } = editor.get()
  const at = doc.lines.findIndex((l) => selected.has(l.id))
  if (at < 0) return
  edit((d) => ({ ...d, lines: d.lines.filter((l) => !selected.has(l.id)) }))
  const next = editor.get().doc.lines
  select(next.slice(Math.min(at, next.length - 1)).slice(0, 1))
}

export function withSign(doc: Doc, lines: Line[], next: Line[]): Doc {
  const ids = new Set(lines.map((l) => l.id))
  return { ...doc, lines: doc.lines.flatMap((l) => (l.id === lines[0].id ? next : ids.has(l.id) ? [] : [l])) }
}

export function replaceSign(lines: Line[], next: Line[]): void {
  edit((doc) => withSign(doc, lines, next))
  select(next)
}

export const mergeSign = (lines: Line[]): void => replaceSign(lines, mergeFrames(lines, settings().signs, player.fps))

/** A selected part of the sign stays selected in its new lines, else the next text edit would miss some of them. */
export function replaceSignInBackground(lines: Line[], next: Line[], parts: { old: Line[]; next: Line[] }[]): void {
  const { active, selected } = editor.get()
  editInBackground((doc) => withSign(doc, lines, next))
  const chosen = parts.filter((p) => p.old.some((l) => selected.has(l.id))).flatMap((p) => {
    const left = p.next.filter((l) => selected.has(l.id))
    return left.length && !p.old.every((l) => selected.has(l.id)) ? left : p.next
  })
  if (!chosen.length) return
  const old = new Set(lines.map((l) => l.id))
  const isActiveHere = active !== null && old.has(active)
  setSelection(new Set([...[...selected].filter((id) => !old.has(id)), ...chosen.map((l) => l.id)]),
    isActiveHere ? (chosen.find((l) => l.id === active) ?? chosen[0]).id : active)
}

export function fragmentOf(name: string, segmentName: string | null): Fragment {
  const { doc } = editor.get()
  const segment = doc.segments.find((s) => s.name === segmentName) ?? null
  if (segmentName !== null && !segment) throw new Error(`Позначки «${segmentName}» уже немає. Позначте це місце ще раз.`)
  return makeFragment(doc, segment ? doc.lines.filter((l) => inSegment(l, segment)) : selectedLines(), name, segment)
}

/** A song replaces the marked song of this episode. Anything else is added at the current time and deletes no line. */
export function placeFragment(f: Fragment, at?: number): { doc: Doc; added: Line[]; isFitting: boolean } {
  const { doc } = editor.get()
  const marked = f.segment ? doc.segments.find((s) => s.name === f.segment)?.start : undefined
  return { ...insertFragment(doc, f, at ?? marked ?? Math.round(player.time()), at === undefined && marked !== undefined), isFitting: fitsFrame(doc, f) }
}

export function pasteFragment(f: Fragment, at?: number): void {
  const { doc, added, isFitting } = placeFragment(f, at)
  edit(() => doc)
  select(added)
  const note = `Вставлено рядків: ${added.length}`
  if (isFitting) notify(note)
  else notify(`${note}. Фрагмент зроблено для кадру ${f.width}×${f.height}, тому перевірте розмір і положення написів.`, true)
}

export const copySelected = (): string => JSON.stringify(fragmentOf('', null))
export const pasteText = (text: string, keepTime: boolean): void => {
  const f = parseFragment(text)
  pasteFragment(f, keepTime ? f.at : undefined)
}
