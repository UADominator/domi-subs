import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, type Rectangle, screen } from 'electron'
import { START_PAGE } from './protocol'

const SAVE_TIMEOUT_MS = 10_000
let win: BrowserWindow

export const window = (): BrowserWindow => win
export const sendToPage = (channel: string, ...args: unknown[]): void => {
  if (!win.isDestroyed()) win.webContents.send(channel, ...args)
}

interface Place { bounds: Rectangle; maximized: boolean }
const placeFile = (): string => join(app.getPath('userData'), 'window.json')

/** The last place of the window, unless that monitor is gone. */
function readPlace(): Place | null {
  try {
    const place = JSON.parse(readFileSync(placeFile(), 'utf8')) as Place
    const { x, y, width, height } = place.bounds
    const visible = screen.getAllDisplays().some(({ workArea: a }) =>
      x < a.x + a.width - 50 && x + width > a.x + 50 && y >= a.y - 10 && y < a.y + a.height - 50 && height > 0)
    return visible ? place : null
  } catch {
    return null
  }
}

/** The page saves its work first. When that fails, the user decides. */
async function saveThenClose(): Promise<void> {
  // In full screen, a maximized window reports the wrong place.
  if (win.isFullScreen()) win.setFullScreen(false)
  try {
    writeFileSync(placeFile(), JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }))
  } catch (e) {
    console.error('Window place:', e)
  }
  const error = await new Promise<string | null>((resolve) => {
    const timer = setTimeout(() => resolve('Редактор не відповідає'), SAVE_TIMEOUT_MS)
    ipcMain.once('closeReady', (_e, message: string | null) => { clearTimeout(timer); resolve(message) })
    sendToPage('close')
  })
  if (error && dialog.showMessageBoxSync(win, {
    type: 'warning', message: 'Не вдалося зберегти зміни', detail: error, buttons: ['Скасувати', 'Закрити без збереження'], cancelId: 0
  }) === 0) return
  win.destroy()
}

export function createWindow(): void {
  const place = readPlace()
  win = new BrowserWindow({
    width: 1600, height: 950, ...place?.bounds, minWidth: 1100, minHeight: 650, backgroundColor: '#17181c', title: 'Domi subs',
    webPreferences: { preload: join(__dirname, '../preload/index.js'), spellcheck: false }
  })
  // A pinned taskbar button must start the launcher: the folder of this exe changes with each update.
  const launcher = process.env.DOMI_LAUNCHER
  if (launcher) win.setAppDetails({
    appId: 'Dominator.DomiSubs', appIconPath: launcher, appIconIndex: 0, relaunchCommand: `"${launcher}"`, relaunchDisplayName: 'Domi subs'
  })
  if (place?.maximized) win.maximize()
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.on('context-menu', (_e, p) => {
    if (p.isEditable) Menu.buildFromTemplate([
      { role: 'cut', label: 'Вирізати' }, { role: 'copy', label: 'Копіювати' }, { role: 'paste', label: 'Вставити' }
    ]).popup()
  })
  let closing = false
  win.on('close', (e) => {
    e.preventDefault()
    if (closing) return
    closing = true
    void saveThenClose().finally(() => { closing = false })
  })
  void win.loadURL(START_PAGE)
}
