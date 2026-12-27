import type { FileMatrix, Matrix } from './document'
import type { Fragment } from './fragment'
import type { Term } from './glossary'
import type { Chapter } from './segments'
import type { Encoder, Settings } from './settings'
import type { SavedStyle } from './styles'
import type { TrackFile } from './tracks'

/** isWholeFile = the bitrate also includes the sound, because the file does not give it for the picture. */
export interface SourceQuality {
  codec: string; width: number; height: number; bits: number; bitrate: number; isWholeFile: boolean; size: number
}

export interface OpenedVideo {
  path: string
  quality: SourceQuality
  matrix: Matrix
  duration: number
  fps: number
  chapters: Chapter[]
  previewUrl: string
  fontUrls: string[]
  /** All text subtitles found in the video and next to it. */
  tracks: TrackFile[]
  /** The track to translate from. */
  sourceTrack: string | null
  glossaryPath: string
  glossary: Term[]
}

/** dropOthers = "mux" leaves out the subtitles of the source. */
export interface ExportOptions { video: string; ass: string; mode: 'burn' | 'mux'; dropOthers: boolean; encoder: Encoder; quality: number }
/** A short part of the video. "ass" is null without subtitles. "vertical" is 9:16. */
export interface ClipOptions { video: string; ass: string | null; start: number; end: number; vertical: boolean; encoder: Encoder; quality: number }

export type ChatEvent =
  | { type: 'session'; id: string }
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string }
  | { type: 'error'; message: string }
  | { type: 'done' }

/** "image" is a JPEG in base64. */
export interface ToolResult { text: string; image?: string }

/** "picture" is a subtitle image, placed in pixels of the result. */
export interface FrameOptions {
  video: string; time: number; width: number; height: number; ass: string | null
  picture: { url: string; x: number; y: number; width: number; height: number } | null
}

/** x and y go from 0 to 1. "matrix" decodes the picture, null = the one of the video. */
export interface ColorOptions { video: string; time: number; matrix: FileMatrix | null; points: { x: number; y: number }[] }

/** "job" is the number to cancel it with, null when that is not possible. "elapsed" is only for a render. */
export interface Progress { label: string; percent: number | null; job: number | null; elapsed?: number }
/** canInstall is false when the user has to install the package. */
export interface Update { version: string; canInstall: boolean }
export interface LibraryItem { file: string; fragment: Fragment }
export interface Episode { path: string; /** The translation file. */ work: string; translated: boolean }
/** saveDir and subsDir: '' = beside the video. */
export interface Folder { path: string; saveDir: string; subsDir: string; episodes: Episode[] }
export type FileKind = 'project' | 'video' | 'track'
/** isOwn = the files belong to the user. isReady = they are on the disk. */
export interface SpeechModel { id: string; name: string; isOwn: boolean; isReady: boolean; /** Bytes to download, with the engine. */ size: number }
/** "language" is '' for the language of the audio track. */
export interface SpeechOptions { video: string; start: number; end: number; model: string; language: '' | 'ja' | 'zh' }

export interface Api {
  settings(): Settings
  onSettings(cb: (s: Settings) => void): () => void
  onSettingsError(cb: (message: string) => void): () => void
  saveSettings(s: Settings): Promise<void>
  resetSettings(): Promise<void>
  prompt(): Promise<string>
  savePrompt(text: string): Promise<void>
  pickFolder(near?: string): Promise<string | null>

  startupFile(last: string | null): Promise<string | null>
  /** A file from a second start of the app. */
  onOpenFile(cb: (path: string) => void): () => void
  pathOf(file: File): string
  /** "near" is a file whose folder the dialog shows first. */
  pick(kind: FileKind, near?: string | null): Promise<string | null>
  openVideo(path: string): Promise<OpenedVideo>
  videoFor(assPath: string): Promise<string | null>
  /** null when the file does not exist. */
  readAss(path: string): Promise<string | null>
  /** Where the translation of an opened file is. */
  workPath(file: string, video: string | null): Promise<string>
  folder(path: string): Promise<Folder>
  /** Current "work" paths of untranslated episodes that already have a file in the new saveDir. */
  finishedAt(path: string, saveDir: string): Promise<string[]>
  /** A new saveDir also moves the existing translations. */
  setFolder(path: string, patch: Partial<Pick<Folder, 'saveDir' | 'subsDir'>>): Promise<Folder>
  openTrack(path: string): Promise<TrackFile>
  makeProxy(path: string): Promise<string>
  peaks(path: string): Promise<Uint8Array>
  /** A subtitle that is part of the picture. x and y go from 0 to 1. null = no text there. */
  catchText(path: string, time: number, x: number, y: number): Promise<{ start: number; end: number; text: string } | null>
  /** A JPEG in base64. */
  frame(o: FrameOptions): Promise<string>
  /** "#RRGGBB" for each point of the video picture, without subtitles. */
  colors(o: ColorOptions): Promise<string[]>

  speechModels(): Promise<SpeechModel[]>
  /** false when the user cancelled it. */
  downloadSpeech(id: string): Promise<boolean>
  /** Downloads the engine when it is missing. false when the user cancelled it. */
  prepareSpeech(id: string): Promise<boolean>
  /** Asks for the files. null when the user changed their mind. */
  addSpeechModel(): Promise<string | null>
  removeSpeechModel(id: string): Promise<void>
  unloadSpeech(): Promise<void>
  onSpeechLoaded(cb: (isLoaded: boolean) => void): () => void
  /** Empty when nobody speaks. */
  transcribe(o: SpeechOptions): Promise<string>

  saveAss(path: string, text: string): Promise<void>
  backup(path: string): Promise<void>
  openBackups(path: string): Promise<void>
  exportAss(suggested: string, text: string): Promise<string | null>
  saveGlossary(path: string, terms: Term[]): Promise<void>
  loadProject(path: string): Promise<unknown>
  saveProject(path: string, state: unknown): Promise<void>
  /** The window waits for this before it closes. */
  onClose(save: () => Promise<void>): () => void

  library(): Promise<LibraryItem[]>
  /** keepsOld = an overwritten file goes to the recycle bin. */
  saveFragment(f: Fragment, keepsOld?: boolean): Promise<void>
  deleteFragment(file: string): Promise<void>
  openLibrary(): Promise<void>

  savedStyles(): Promise<SavedStyle[]>
  saveStyles(styles: SavedStyle[]): Promise<void>

  exportVideo(o: ExportOptions): Promise<string | null>
  exportClip(o: ClipOptions): Promise<string | null>
  /** Any job of the status bar, not only an export. */
  cancelExport(job: number): Promise<void>
  onProgress(cb: (p: Progress | null) => void): () => void

  /** null = this is the latest version. */
  checkUpdate(): Promise<Update | null>
  /** Closes the window when the new version is ready, or opens the download page. */
  installUpdate(): Promise<void>

  isBadWord(word: string): boolean
  suggest(word: string): Promise<string[]>
  addWord(word: string): Promise<void>
  onSpellReady(cb: () => void): () => void

  chatSend(text: string, session: string | null): Promise<void>
  chatStop(): Promise<void>
  onChat(cb: (e: ChatEvent) => void): () => void
  onTool(cb: (name: string, args: any) => Promise<ToolResult>): () => void
}
