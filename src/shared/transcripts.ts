/** Speech that a model recognized. Belongs to a time, not to a line: a line rarely covers a phrase exactly. */
export interface Transcript { id: number; start: number; end: number; text: string; /** Its name. */ model: string; /** The user corrected the text. */ edited?: boolean }

/** The models work best with one or several phrases. */
export const MAX_SPEECH_MS = 60_000

type Span = Pick<Transcript, 'start' | 'end'>
export const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end

/** The same phrase, marked again with other edges. A short phrase inside a long one is not the same. */
export const isSamePhrase = (a: Span, b: Span): boolean =>
  Math.min(a.end, b.end) - Math.max(a.start, b.start) >= Math.max(a.end - a.start, b.end - b.start) / 2

/** In order of time. Takes the place of the same phrase. */
export function withTranscript(items: Transcript[], item: Omit<Transcript, 'id'>): Transcript[] {
  const id = Math.max(0, ...items.map((t) => t.id)) + 1
  return [...items.filter((t) => !isSamePhrase(t, item)), { ...item, id }].sort((a, b) => a.start - b.start)
}
