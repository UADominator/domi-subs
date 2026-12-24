import { createStore } from './store'

/** free = play on, stop = pause at the end of the line, loop = repeat the line. */
export type PlayMode = 'free' | 'stop' | 'loop'
export type Tab = 'episodes' | 'chat' | 'glossary' | 'fragments' | 'signs' | 'styles'

/** Kept between launches. */
export interface Layout {
  /** Panel sizes: pixels for the side panel and the waveform, percent for the rest. */
  side: number
  top: number
  wave: number
  video: number
  tab: Tab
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
  /** Opened files, the latest first. */
  recent: string[]
}

const KEY = 'layout'
const INITIAL: Layout = {
  side: 380, top: 46, wave: 110, video: 58, tab: 'chat', volume: 1, muted: false, waveScale: 0.1, grouped: true,
  playMode: 'free', follow: true, lastFile: null, folder: null, autoSaveStyles: true, recent: []
}

function read(): Partial<Layout> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} }
}

export const layout = createStore<Layout>({ ...INITIAL, ...read() })
layout.subscribe(() => localStorage.setItem(KEY, JSON.stringify(layout.get())))
