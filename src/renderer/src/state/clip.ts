import { createStore } from './store'

/** The part of the timeline to save as a short video. */
export const clip = createStore<{ range: { start: number; end: number } | null }>({ range: null })
