import { join } from 'node:path'
import { app, dialog, Menu, session } from 'electron'
import * as acp from './acp'
import * as claude from './claude'
import { cancelExport, exportEnd } from './export'
import { fileFrom, openInPage, registerIpc } from './ipc'
import { handleScheme, registerScheme } from './protocol'
import { loadSettings, settings } from './settings'
import { cancelSpeechDownload, endSpeech, updateIdle } from './speech'
import * as spell from './spell'
import { cleanCache } from './storage'
import { createWindow, sendToPage, window } from './window'

const ALLOWED = ['fullscreen', 'local-fonts', 'clipboard-sanitized-write', 'clipboard-read']

/** The settings files can be edited in another program: coming back to the window applies the changes. */
function reloadSettings(): void {
  try {
    if (!loadSettings()) return
    acp.endUnused()
    updateIdle()
    sendToPage('settings', settings())
  } catch (e) {
    sendToPage('settingsError', (e as Error).message)
  }
}

// Data stays beside the app. A test run passes its own folder.
// A Linux package installs the app into a read-only folder.
if (!app.commandLine.hasSwitch('user-data-dir')) {
  const inPackage = process.platform === 'linux' && app.isPackaged
  app.setPath('userData', inPackage ? join(app.getPath('appData'), 'domi-subs') : join(app.getAppPath(), 'data'))
}
// In a Windows video overlay, the GPU driver converts the colours itself: the video stops matching the subtitles.
app.commandLine.appendSwitch('disable_direct_composition_video_overlays')
registerScheme()
// Two windows with one episode would write over each other.
const isFirst = app.requestSingleInstanceLock()
if (!isFirst) app.quit()
void app.whenReady().then(() => {
  if (!isFirst) return
  try {
    loadSettings()
  } catch (e) {
    dialog.showErrorBox('Domi subs', (e as Error).message)
    app.exit(1)
    return
  }
  handleScheme()
  Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((_page, permission, reply) => reply(ALLOWED.includes(permission)))
  registerIpc()
  createWindow()
  window().on('focus', reloadSettings)
  window().on('closed', () => { claude.stop(); acp.stop(); cancelExport(); cancelSpeechDownload() })
  app.on('second-instance', (_e, argv, folder) => {
    if (window().isDestroyed()) return
    if (window().isMinimized()) window().restore()
    window().focus()
    const file = fileFrom(argv, folder)
    if (file) openInPage(file)
  })
  spell.load().then(() => sendToPage('spellReady')).catch((e) => console.error('Spellchecker:', e))
  cleanCache().catch((e) => console.error('Cache:', e))
})
// A cancelled export or download still has to delete its unfinished files, and an agent and the speech model outlive the app.
app.on('window-all-closed', () => { void Promise.all([exportEnd(), acp.endAgent(), endSpeech()]).then(() => app.quit()) })
