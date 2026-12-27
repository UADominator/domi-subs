import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Api } from '../shared/api'

const call = (name: string) => (...args: unknown[]): Promise<any> => ipcRenderer.invoke(name, ...args)
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

function on(channel: string, listener: (...args: any[]) => void): () => void {
  const wrapped = (_e: unknown, ...args: unknown[]): void => listener(...args)
  ipcRenderer.on(channel, wrapped)
  return () => { ipcRenderer.removeListener(channel, wrapped) }
}

/** The checks repeat the same words: the answers are kept until the dictionary changes. */
const knownWords = new Map<string, boolean>()
ipcRenderer.on('spellReady', () => knownWords.clear())
function isBadWord(word: string): boolean {
  const known = knownWords.get(word)
  if (known !== undefined) return known
  const bad: boolean | null = ipcRenderer.sendSync('isBadWord', word)
  if (bad !== null) knownWords.set(word, bad)
  return bad ?? false
}

const api: Api = {
  settings: () => ipcRenderer.sendSync('settings'),
  onSettings: (cb) => on('settings', cb),
  onSettingsError: (cb) => on('settingsError', cb),
  saveSettings: call('saveSettings'),
  resetSettings: call('resetSettings'),
  prompt: call('prompt'),
  savePrompt: call('savePrompt'),
  pickFolder: call('pickFolder'),

  startupFile: call('startupFile'),
  onOpenFile: (cb) => on('openFile', cb),
  pathOf: (file) => webUtils.getPathForFile(file),
  pick: call('pick'),
  openVideo: call('openVideo'),
  videoFor: call('videoFor'),
  readAss: call('readAss'),
  workPath: call('workPath'),
  folder: call('folder'),
  finishedAt: call('finishedAt'),
  setFolder: call('setFolder'),
  openTrack: call('openTrack'),
  makeProxy: call('makeProxy'),
  peaks: call('peaks'),
  catchText: call('catchText'),
  frame: call('frame'),
  colors: call('colors'),

  speechModels: call('speechModels'),
  downloadSpeech: call('downloadSpeech'),
  prepareSpeech: call('prepareSpeech'),
  addSpeechModel: call('addSpeechModel'),
  removeSpeechModel: call('removeSpeechModel'),
  unloadSpeech: call('unloadSpeech'),
  onSpeechLoaded: (cb) => on('speechLoaded', cb),
  transcribe: call('transcribe'),

  saveAss: call('saveAss'),
  backup: call('backup'),
  openBackups: call('openBackups'),
  exportAss: call('exportAss'),
  saveGlossary: call('saveGlossary'),
  loadProject: call('loadProject'),
  saveProject: call('saveProject'),
  onClose: (save) => on('close', () => {
    save().then(() => ipcRenderer.send('closeReady', null), (e) => ipcRenderer.send('closeReady', messageOf(e)))
  }),

  library: call('library'),
  saveFragment: call('saveFragment'),
  deleteFragment: call('deleteFragment'),
  openLibrary: call('openLibrary'),

  savedStyles: call('savedStyles'),
  saveStyles: call('saveStyles'),

  exportVideo: call('exportVideo'),
  exportClip: call('exportClip'),
  cancelExport: call('cancelExport'),
  onProgress: (cb) => on('progress', cb),

  checkUpdate: call('checkUpdate'),
  installUpdate: call('installUpdate'),

  isBadWord,
  suggest: call('suggest'),
  addWord: call('addWord'),
  onSpellReady: (cb) => on('spellReady', cb),

  chatSend: call('chatSend'),
  chatStop: call('chatStop'),
  onChat: (cb) => on('chat', cb),
  onTool: (cb) => on('tool', (id: number, name: string, args: unknown) => {
    cb(name, args).then((result) => ipcRenderer.send('toolResult', id, null, result), (e) => ipcRenderer.send('toolResult', id, messageOf(e), null))
  })
}

contextBridge.exposeInMainWorld('api', api)
