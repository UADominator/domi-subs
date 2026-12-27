import type { Transcript } from '../../../shared/transcripts'
import { createStore } from './store'

/** Kept with the episode, but not in the .ass file. */
export const transcripts = createStore<{ items: Transcript[] }>({ items: [] })

export const correctTranscript = (id: number, text: string): void =>
  transcripts.set({ items: transcripts.get().items.map((t) => (t.id === id ? { ...t, text, edited: true } : t)) })
export const removeTranscript = (id: number): void => transcripts.set({ items: transcripts.get().items.filter((t) => t.id !== id) })
