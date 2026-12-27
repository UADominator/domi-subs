import { createStore } from './store'

/** The marked part of the timeline: to recognize the speech or to save a short video. */
export const clip = createStore<{ range: { start: number; end: number } | null }>({ range: null })
