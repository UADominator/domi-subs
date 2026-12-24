import { FRAGMENT_EXT } from '../../../shared/fragment'
import { callTool } from './agent'
import { chat } from './chat'
import { handleKey, isTyping, releaseFocus } from './commands'
import { copySelected, editor, pasteText } from './editor'
import { layout } from './layout'
import { attempt, fail, notify } from './notice'
import { startPlayback } from './playback'
import { open, project, save, scheduleSave } from './project'
import { flushStyles, startStyles } from './savedStyles'

const SESSION_SAVE_MS = 5000
let shiftHeld = false

function onCopy(e: ClipboardEvent): void {
  if (isTyping() || getSelection()?.toString() || !editor.get().selected.size) return
  e.preventDefault()
  e.clipboardData?.setData('text/plain', copySelected())
  notify(`Скопійовано рядків: ${editor.get().selected.size}`)
}

/** Without an open file the lines have no place on the disk. */
function pasteInto(text: string, keepTime: boolean): void {
  if (!project.get().path) throw new Error('Спочатку відкрийте відео або файл .ass')
  pasteText(text, keepTime)
}

function onPaste(e: ClipboardEvent): void {
  const text = e.clipboardData?.getData('text/plain') ?? ''
  if (isTyping() || document.fullscreenElement || !text.startsWith('{')) return
  e.preventDefault()
  attempt(() => pasteInto(text, shiftHeld))()
}

function onDrop(e: DragEvent): void {
  e.preventDefault()
  const file = e.dataTransfer?.files[0]
  if (!file) return
  const path = window.api.pathOf(file)
  attempt(async () => (path.endsWith(FRAGMENT_EXT) ? pasteInto(await file.text(), false) : open(path)))()
}

export function startSession(): void {
  window.addEventListener('keydown', (e) => { shiftHeld = e.shiftKey; handleKey(e) })
  window.addEventListener('click', releaseFocus)
  window.addEventListener('change', (e) => { if (e.target instanceof HTMLSelectElement) e.target.blur() })
  // A drag that starts inside the window is always an accident.
  document.addEventListener('dragstart', (e) => e.preventDefault())
  document.addEventListener('copy', onCopy)
  document.addEventListener('paste', onPaste)
  window.addEventListener('dragover', (e) => e.preventDefault())
  window.addEventListener('drop', onDrop)

  startPlayback()
  editor.subscribe(scheduleSave)
  startStyles()
  setInterval(() => { if (project.get().saving === 'saved' && !chat.get().busy) save().catch(fail) }, SESSION_SAVE_MS)
  window.api.onClose(async () => {
    // The window already left full screen, but the page did not. The user can still cancel the close.
    if (document.fullscreenElement) document.exitFullscreen().catch(fail)
    // An open field saves its text on blur.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const failed = (await Promise.allSettled([save(), flushStyles()])).find((r) => r.status === 'rejected')
    if (failed) throw failed.reason
  })
  window.api.onTool(callTool)
  window.api.onOpenFile((file) => attempt(() => open(file))())

  window.api.startupFile(layout.get().lastFile).then((file) => (file ? open(file) : undefined)).catch(fail)
}
