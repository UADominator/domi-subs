import type { Command } from '../../../shared/settings'
import { activeLine, copySelected, deleteSelected, pasteText, redo, select, setEnd, setStart, setStatus, targetLines, undo } from './editor'
import { attempt, notify } from './notice'
import { player } from './player'
import { layout, type PlayMode } from './layout'
import { save } from './project'
import { hasModifier, keyLabel, keyName } from './keys'
import { currentIndex, rows } from './rows'
import { settings } from './settings'
import { createStore } from './store'

export const replaceBar = createStore({ open: false })

export function step(by: number): void {
  const list = rows()
  const next = list[Math.min(list.length - 1, Math.max(0, currentIndex(list) + by))]
  if (next) select(next.lines, true)
}

/** Closer than this after a start, "previous" goes to the line before and not to the same start. */
const START_ZONE_MS = 400

/** Counts from the playhead and not from the selected row. */
function stepFromPlayhead(by: 1 | -1): void {
  const now = player.time()
  const list = rows().map((r) => ({ lines: r.lines, start: Math.min(...r.lines.map((l) => l.start)) })).sort((a, b) => a.start - b.start)
  const next = by > 0 ? list.find((r) => r.start > now) : list.findLast((r) => r.start < now - START_ZONE_MS)
  if (next) select(next.lines, true)
}

/** The next row is found first: an approved row can leave the filtered list. */
function approve(): void {
  if (!activeLine()) return
  const list = rows()
  const next = list[currentIndex(list) + 1]
  setStatus('ok')
  if (next) select(next.lines, true)
}

/** The whole page is in full screen, and the styles leave only the video: tooltips and menus still work. */
const toggleFullscreen = attempt(async () => {
  if (document.fullscreenElement) { await document.exitFullscreen(); return }
  // Else the space bar would type into a field that nobody sees.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  await document.documentElement.requestFullscreen()
})

const MODE_ON: Record<PlayMode, string> = { free: 'У кінці рядка: продовжити', stop: 'У кінці рядка: зупинити', loop: 'У кінці рядка: повторювати' }

export function setMode(playMode: PlayMode): void {
  layout.set({ playMode })
  // The end of a replay must not stop the loop or the free playback.
  if (playMode !== 'stop') player.stopAt = null
}

/** The second press turns the mode off. */
function toggleMode(mode: PlayMode): void {
  const playMode = layout.get().playMode === mode ? 'free' : mode
  setMode(playMode)
  notify(MODE_ON[playMode])
}

function toggleFollow(): void {
  const follow = !layout.get().follow
  layout.set({ follow })
  notify(follow ? 'Рядок, який відтворюється, виділяється' : 'Рядок, який відтворюється, не виділяється')
}

export function playLine(): void {
  const lines = targetLines()
  if (!lines.length) return
  // In the loop mode the end of the line must not stop the playback.
  if (layout.get().playMode === 'loop') player.playFrom(Math.min(...lines.map((l) => l.start)))
  else player.playRange(Math.min(...lines.map((l) => l.start)), Math.max(...lines.map((l) => l.end)))
}

export const COMMANDS: Record<Command, () => void> = {
  save: attempt(save),
  undo,
  redo,
  play: () => player.toggle(),
  replay: () => {
    const lines = targetLines()
    if (lines.length) player.seekInto(Math.min(...lines.map((l) => l.start)))
  },
  startHere: () => setStart(Math.round(player.time())),
  endHere: () => setEnd(Math.round(player.time())),
  approve,
  doubt: () => { if (activeLine()) setStatus('doubt') },
  previous: () => step(-1),
  next: () => step(1),
  previousHere: () => stepFromPlayhead(-1),
  nextHere: () => stepFromPlayhead(1),
  back: () => player.skip(-settings().playback.seekStepSeconds * 1000),
  forward: () => player.skip(settings().playback.seekStepSeconds * 1000),
  frameBack: () => player.step(-1),
  frameForward: () => player.step(1),
  replace: () => replaceBar.set({ open: !replaceBar.get().open }),
  delete: deleteSelected,
  deselect: () => select([]),
  fullscreen: toggleFullscreen,
  loop: () => toggleMode('loop'),
  stop: () => toggleMode('stop'),
  follow: toggleFollow
}

/** "Готово (Ctrl+Enter)" for a tooltip. */
export const hint = (label: string, command: Command): string => {
  const key = settings().hotkeys[command][0]
  return key ? `${label} (${keyLabel(key)})` : label
}

const isTextField = (t: EventTarget | null): boolean =>
  t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'color'].includes(t.type))
export const isTyping = (): boolean => isTextField(document.activeElement)

/** A field of the document has data-document. In any other field, undo changes the typed text. */
const hasOwnUndo = (t: EventTarget | null): boolean =>
  isTextField(t) && !(t instanceof HTMLSelectElement) && !('document' in (t as HTMLElement).dataset)

/** These have another meaning inside a text field. */
const NOT_WHILE_TYPING = new Set<Command>(['frameBack', 'frameForward', 'delete'])

/** The others change lines that are not visible in full screen. */
const IN_FULLSCREEN = new Set<Command>([
  'fullscreen', 'play', 'replay', 'back', 'forward', 'frameBack', 'frameForward', 'previous', 'next', 'previousHere', 'nextHere', 'save', 'loop', 'stop', 'follow'
])

/** For the menu. The keys use the copy and paste events of the browser instead. */
export const copyLines = attempt(async () => { await navigator.clipboard.writeText(copySelected()); notify('Рядки скопійовано') })
export const pasteLines = attempt(async () => pasteText(await navigator.clipboard.readText(), false))

/** A clicked button or slider keeps the focus: the space bar would press it instead of playing the video. */
export function releaseFocus(e: MouseEvent): void {
  const { activeElement } = document
  const isMouse = e.detail > 0
  if (isMouse && activeElement instanceof HTMLElement && activeElement.matches('button, input[type=range], input[type=checkbox], input[type=radio]')) activeElement.blur()
}

let isCancelled = false
/** For fields that save on blur: Escape drops the draft. */
export const isDraftCancelled = (): boolean => isCancelled

export function handleKey(e: KeyboardEvent): void {
  const name = keyName(e)
  if (!name || document.querySelector('[role=dialog]')) return
  if (name === 'Escape' && document.fullscreenElement) {
    e.preventDefault()
    COMMANDS.fullscreen()
    return
  }
  // The keys work for the video again.
  if (name === 'Escape' && isTextField(e.target)) {
    isCancelled = true
    const field = e.target as HTMLElement
    field.blur()
    isCancelled = false
    return
  }
  const command = (Object.keys(COMMANDS) as Command[]).find((c) => settings().hotkeys[c].includes(name))
  if (!command) return
  if (isTextField(e.target) && (!hasModifier(e) || NOT_WHILE_TYPING.has(command))) return
  if ((command === 'undo' || command === 'redo') && hasOwnUndo(e.target)) return
  // These two keys press the focused button.
  if (e.target instanceof HTMLButtonElement && ['Space', 'Enter'].includes(name)) return
  // Also for a blocked command: the undo of the browser changes a field without the focus.
  e.preventDefault()
  if (document.fullscreenElement && !IN_FULLSCREEN.has(command)) return
  COMMANDS[command]()
}
