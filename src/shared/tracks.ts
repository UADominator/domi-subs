import { type Line, parseAss, shownText } from './document'
import { isDrawing, visible } from './tags'

/** A subtitle track as the main process gives it. */
export interface TrackFile { id: string; label: string; text: string; /** Set for a file that the user added. */ path?: string; /** Set for a track that was read from images. */ pictures?: Picture[] }

export interface Picture { start: number; end: number; url: string }

interface Cue { start: number; end: number; text: string; placed: boolean }
export interface Track { id: string; label: string; path?: string; pictures: Picture[]; source: string; cues: Cue[]; longest: number }

const MIN_OVERLAP = 0.3
const isPlaced = (text: string): boolean => /\\(pos|move)\(/.test(text)

export function readTrack({ id, label, path, text, pictures = [] }: TrackFile): Track {
  const cues = parseAss(text).lines
    .filter((l) => !l.comment && !isDrawing(l.text) && visible(l.text))
    .map((l) => ({ start: l.start, end: l.end, text: visible(l.text), placed: isPlaced(l.text) }))
    .sort((a, b) => a.start - b.start)
  return { id, label, path, pictures, source: text, cues, longest: Math.max(0, ...cues.map((c) => c.end - c.start)) }
}

/** What the other track says during this line. Speech is compared with speech, and signs with signs. */
export function textAt(track: Track, l: Line): string {
  let low = 0
  let high = track.cues.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (track.cues[middle].start < l.start - track.longest) low = middle + 1
    else high = middle
  }
  const found: Cue[] = []
  for (let i = low; i < track.cues.length && track.cues[i].start < l.end; i++) {
    const c = track.cues[i]
    const shared = Math.min(c.end, l.end) - Math.max(c.start, l.start)
    if (shared > MIN_OVERLAP * Math.min(c.end - c.start, l.end - l.start)) found.push(c)
  }
  const placed = isPlaced(shownText(l))
  return [...new Set(found.filter((c) => c.placed === placed).map((c) => c.text))].join(' / ')
}

/** The track with the same text comes first: the user can correct the original. */
export const pictureAt = (tracks: Track[], l: Line, sourceTrack: string | null): Picture | undefined => {
  const middle = (l.start + l.end) / 2
  const own = tracks.find((t) => t.pictures.length && l.orig !== null && textAt(t, l) === visible(l.orig)) ?? tracks.find((t) => t.id === sourceTrack)
  return own?.pictures.find((p) => p.start <= middle && middle < p.end)
}
