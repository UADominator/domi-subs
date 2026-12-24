import { type Doc, type Line, parseAss, shownText } from './document'
import { isDrawing, visible } from './tags'

/** A subtitle track as the main process gives it. */
export interface TrackFile { id: string; label: string; text: string; /** Set for a file that the user added. */ path?: string; /** Set for a track that was read from images. */ pictures?: Picture[] }

export interface Picture {
  start: number; end: number
  /** Dark text on white. */
  url: string
  /** As on the disc, with its place on the screen. */
  colorUrl: string; x: number; y: number; width: number; height: number; screenWidth: number; screenHeight: number
}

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

/** The pictures that the original of this document was read from. Another file can be opened with the same video. */
export function originalPictures(tracks: Track[], doc: Doc, sourceTrack: string | null): Picture[] {
  const track = tracks.find((t) => t.id === (doc.track ?? sourceTrack))
  if (!track?.pictures.length) return []
  if (doc.track === track.id) return track.pictures
  // Different subtitles share short lines, and the user can correct some lines of the original.
  const originals = doc.lines.filter((l) => l.orig && visible(l.orig))
  const same = originals.filter((l) => textAt(track, l) === visible(l.orig!))
  return same.length > originals.length / 2 ? track.pictures : []
}

/** Empty pixels on each side of a picture. */
export const PICTURE_MARGIN = 20

interface Box { x: number; y: number; width: number; height: number }

/** The part of the disc screen that the video shows, and the place of the picture there. Both in square pixels. */
export function pictureView(p: Box & Pick<Picture, 'screenWidth' | 'screenHeight'>, videoWidth: number, videoHeight: number): { view: Box; image: Box } {
  const { screenWidth, screenHeight } = p
  const videoAspect = videoWidth / videoHeight
  // A standard definition disc stores 4:3 and 16:9 in the same 720 pixels.
  const isAnamorphic = screenWidth === 720 && (screenHeight === 480 || screenHeight === 576)
  const aspect = !isAnamorphic ? screenWidth / screenHeight : videoAspect < (4 / 3 + 16 / 9) / 2 ? 4 / 3 : 16 / 9
  const fullWidth = screenHeight * aspect
  // The video can come without the black bars of the disc.
  const width = Math.min(fullWidth, screenHeight * videoAspect)
  const height = Math.min(screenHeight, fullWidth / videoAspect)
  const view = { x: (fullWidth - width) / 2, y: (screenHeight - height) / 2, width, height }

  const stretch = fullWidth / screenWidth
  const textWidth = (p.width - 2 * PICTURE_MARGIN) * stretch
  const textHeight = p.height - 2 * PICTURE_MARGIN
  // Text in the bars moves onto the video, else it is cut off.
  const scale = Math.min(1, width / textWidth, height / textHeight)
  const fit = (middle: number, size: number, from: number, room: number): number =>
    Math.max(from, Math.min(middle - size / 2, from + room - size))
  const x = fit((p.x + p.width / 2) * stretch, textWidth * scale, view.x, width)
  const y = fit(p.y + p.height / 2, textHeight * scale, view.y, height)
  return {
    view,
    image: { x: x - PICTURE_MARGIN * stretch * scale, y: y - PICTURE_MARGIN * scale, width: p.width * stretch * scale, height: p.height * scale }
  }
}
