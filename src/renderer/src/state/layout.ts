import type { SpeechOptions } from '../../../shared/api'
import type { Encoder } from '../../../shared/settings'
import { type Block, checkedBlocks, oneBlock, type Tab, withOpenTab } from './sides'
import { createStore } from './store'

/** free = play on, stop = pause at the end of the line, loop = repeat the line. */
export type PlayMode = 'free' | 'stop' | 'loop'

export interface Encoding { encoder: Encoder; quality: number }

/** Kept between launches. */
export interface Layout {
  /** Panel sizes: pixels for the side panel and the waveform, percent for the rest. */
  side: number
  top: number
  wave: number
  video: number
  /** The side panel, from top to bottom. */
  blocks: Block[]
  volume: number
  muted: boolean
  /** Pixels per millisecond. */
  waveScale: number
  /** Show lines with one text as one row. */
  grouped: boolean
  playMode: PlayMode
  /** Select the line that sounds now. */
  follow: boolean
  lastFile: string | null
  /** Its episodes are listed. */
  folder: string | null
  /** Changed styles are kept for other episodes. */
  autoSaveStyles: boolean
  /** null = the first one that is ready. */
  speechModel: string | null
  speechLanguage: SpeechOptions['language']
  /** Last choices in the export and clip windows. */
  export: Encoding
  clip: Encoding & { vertical: boolean; withSubtitles: boolean }
  /** Opened files, the latest first. */
  recent: string[]
}

const KEY = 'layout'
const INITIAL: Layout = {
  side: 380, top: 46, wave: 110, video: 58, blocks: oneBlock('chat'), volume: 1, muted: false, waveScale: 0.1, grouped: true,
  playMode: 'free', follow: true, lastFile: null, folder: null, autoSaveStyles: true, speechModel: null, speechLanguage: '', recent: [],
  export: { encoder: 'h264_nvenc', quality: 20 }, clip: { encoder: 'h264_nvenc', quality: 20, vertical: false, withSubtitles: true }
}

function read(): Partial<Layout> {
  try {
    // "tab" is from the time of one block.
    const { tab, ...stored } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Layout> & { tab?: Tab }
    return { ...stored, blocks: checkedBlocks(stored.blocks, tab ?? 'chat') }
  } catch { return {} }
}

export const layout = createStore<Layout>({ ...INITIAL, ...read() })
export const openTab = (tab: Tab): void => layout.set({ blocks: withOpenTab(layout.get().blocks, tab) })
export const isTabOpen = (blocks: Block[], tab: Tab): boolean => blocks.some((b) => b.tab === tab)
layout.subscribe(() => localStorage.setItem(KEY, JSON.stringify(layout.get())))
