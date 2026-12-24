import { ffmpeg, probe, videoStream } from './ffmpeg'
import type { Picture } from './pgs'

/** The time of a subtitle that is part of the video picture, and a clean picture of its text. */
export type BurnedText = Pick<Picture, 'start' | 'end' | 'width' | 'height' | 'pixels'>

interface Box { left: number; top: number; right: number; bottom: number }
interface Glyph extends Box { pixels: number[]; outline: number[]; /** Brightness of the brightest part. */ peak: number; contrast: number }
interface Frame { width: number; height: number; luma: Uint8Array; rgb: Uint8Array }

/** Sizes below are for a video of this height and grow with the picture. */
const BASE_HEIGHT = 720
/** Half of the widest letter stroke. */
const STROKE = 4
const MIN_GLYPH_AREA = 6
const MAX_GLYPH_HEIGHT = 60
/** How far from a letter the user may click. */
const REACH = 30
/** Searched above and below the click, as a part of the picture height. */
const BAND = 0.15
/** Letters at this distance from the click count half as much as those under it. */
const NEAR = 4
const WORD_GAP = 22
const ROW_GAP = 16
const PADDING = 12
/** A letter is at most this much darker than the brightest letter near the click, 0-255. */
const LETTER_RANGE = 40
const PEAK_RANGE = 12
/** An outline is at least this much darker than the letter. */
const OUTLINE_CONTRAST = 30
/** Letters of one subtitle have similar outlines. Keeps a second language apart. */
const OUTLINE_DISTANCE = 75
/** The part of the original contrast that still counts as visible: the middle of a fade. */
const VISIBLE = 0.5
/** From the full letter colour to white paper. */
const INK_RANGE = 90
const CHUNK_SECONDS = 3
const MAX_SECONDS = 30
/** Shorter is unreadable: a moving piece of the picture. */
const MIN_LENGTH_MS = 200
/** Tesseract needs letters that are about 30 pixels high. */
const ENLARGE = 3

/** The smallest or the biggest value in a square around each pixel. */
function extreme(source: Uint8Array, width: number, height: number, radius: number, pick: (a: number, b: number) => number): Uint8Array {
  const pass = (from: Uint8Array, length: number, step: number, lines: number, lineStep: number): Uint8Array => {
    const out = new Uint8Array(from.length)
    for (let line = 0; line < lines; line++) {
      for (let i = 0; i < length; i++) {
        let best = from[line * lineStep + i * step]
        for (let k = Math.max(0, i - radius); k <= Math.min(length - 1, i + radius); k++) best = pick(best, from[line * lineStep + k * step])
        out[line * lineStep + i * step] = best
      }
    }
    return out
  }
  return pass(pass(source, width, 1, height, width), height, width, width, 1)
}

const lumaOf = ([r, g, b]: number[]): number => r * 0.299 + g * 0.587 + b * 0.114
const median = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0

/** How much each pixel stands out from its surroundings. 0 for wide bright areas, such as a white shirt behind the text. */
function relief({ luma, width, height }: Frame, scale: number): Uint8Array {
  const radius = Math.round(STROKE * scale)
  const opened = extreme(extreme(luma, width, height, radius, Math.min), width, height, radius, Math.max)
  return luma.map((v, i) => v - opened[i])
}

/** Thin shapes that are as bright as the brightest thin shape near the click. */
function letterMask(frame: Frame, x: number, y: number, scale: number): Uint8Array {
  const { luma, width, height } = frame
  const thin = relief(frame, scale).map((v) => (v > OUTLINE_CONTRAST ? 1 : 0))
  const reach = REACH * scale
  const near: number[] = []
  for (let ny = Math.max(0, Math.round(y - reach)); ny < Math.min(height, y + reach); ny++) {
    for (let nx = Math.max(0, Math.round(x - reach)); nx < Math.min(width, x + reach); nx++) {
      if (thin[ny * width + nx]) near.push(luma[ny * width + nx])
    }
  }
  const letter = near.sort((a, b) => a - b)[Math.floor(near.length * 0.95)] ?? 255
  return thin.map((v, i) => (v && luma[i] > letter - LETTER_RANGE ? 1 : 0))
}

function outlineColor(pixels: number[], { luma, rgb, width }: Frame): number[] {
  const ring = new Set<number>()
  // The darkest neighbour of an edge pixel is the outline, not the background behind it.
  for (const p of pixels) {
    let darkest = p
    for (const by of [-1, 1, -width, width]) for (const n of [p + by, p + by * 2]) if (luma[n] < luma[darkest]) darkest = n
    if (darkest !== p) ring.add(darkest)
  }
  return [0, 1, 2].map((channel) => median([...ring].map((p) => rgb[p * 3 + channel])))
}

function findGlyphs(frame: Frame, mask: Uint8Array, scale: number): Glyph[] {
  const { width, height, luma } = frame
  const glyphs: Glyph[] = []
  for (let seed = 0; seed < mask.length; seed++) {
    if (!mask[seed]) continue
    mask[seed] = 0
    const pixels = [seed]
    const box: Box = { left: width, top: height, right: 0, bottom: 0 }
    for (let i = 0; i < pixels.length; i++) {
      const x = pixels[i] % width
      const y = (pixels[i] - x) / width
      box.left = Math.min(box.left, x); box.right = Math.max(box.right, x)
      box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y)
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const next = ny * width + nx
          if (mask[next]) { mask[next] = 0; pixels.push(next) }
        }
      }
    }
    if (pixels.length < MIN_GLYPH_AREA * scale ** 2 || box.bottom - box.top > MAX_GLYPH_HEIGHT * scale) continue
    const outline = outlineColor(pixels, frame)
    const peak = pixels.map((p) => luma[p]).sort((a, b) => a - b)[Math.floor(pixels.length * 0.9)]
    glyphs.push({ ...box, pixels, outline, peak, contrast: Math.max(0, peak - lumaOf(outline)) })
  }
  return glyphs
}

const gapX = (a: Box, b: Box): number => Math.max(0, a.left - b.right, b.left - a.right)
const gapY = (a: Box, b: Box): number => Math.max(0, a.top - b.bottom, b.top - a.bottom)
const distance = (a: number[], b: number[]): number => Math.hypot(...a.map((v, i) => v - b[i]))

/** Grows from the letter under the pointer to its neighbours of the same look. */
function textAt(frame: Frame, x: number, y: number, scale: number): Glyph[] {
  const click: Box = { left: x, right: x, top: y, bottom: y }
  const away = (g: Glyph): number => Math.hypot(gapX(g, click), gapY(g, click))
  let rest = findGlyphs(frame, letterMask(frame, x, y, scale), scale)
  const near = rest.filter((g) => away(g) <= REACH * scale)
  // Pieces of the background differ from each other, so the letter is the one with the most similar neighbours.
  const support = (g: Glyph): number => near.reduce((sum, other) =>
    sum + (distance(g.outline, other.outline) < OUTLINE_DISTANCE ? (other.pixels.length * other.contrast) / (1 + away(other) / (NEAR * scale)) : 0), 0)
  const [first] = near.map((g) => ({ g, support: support(g) })).sort((a, b) => b.support - a.support).map(({ g }) => g)
  if (!first) return []
  const text = [first]
  rest = rest.filter((g) => g !== first && distance(g.outline, first.outline) < OUTLINE_DISTANCE)
  for (let i = 0; i < text.length; i++) {
    const isNear = (g: Glyph): boolean => gapX(g, text[i]) <= WORD_GAP * scale && gapY(g, text[i]) <= ROW_GAP * scale
    text.push(...rest.filter(isNear))
    rest = rest.filter((g) => !isNear(g))
  }
  // Pieces of the background between the letters are darker than the letters.
  const usual = median(text.map((g) => g.peak))
  const letters = text.filter((g) => g.peak > usual - PEAK_RANGE)
  return letters.length > 1 ? letters : []
}

/** The part of the text in a frame: 1 = as in the first frame, 0 = nothing. Only letters and their outlines count. */
function matcher(first: Uint8Array, points: number[]): (frame: Uint8Array) => number {
  const mean = points.reduce((sum, p) => sum + first[p], 0) / points.length
  const weights = points.map((p) => first[p] - mean)
  const total = weights.reduce((sum, w) => sum + w * w, 0)
  return (frame) => points.reduce((sum, p, i) => sum + weights[i] * frame[p], 0) / total
}

/** Dark letters on white, enlarged for recognition. The darkest moment of each pixel hides the moving background. */
function cleanPicture(frames: Uint8Array[], near: Uint8Array, width: number, height: number): Pick<Picture, 'width' | 'height' | 'pixels'> {
  const darkest = frames[0].map((_, i) => Math.min(...frames.map((f) => f[i])))
  const letter = [...darkest].filter((_, i) => near[i]).sort((a, b) => a - b)
  const full = letter[Math.floor(letter.length * 0.9)]
  const ink = darkest.map((v, i) => (near[i] ? Math.max(0, Math.min(255, ((full - v) / INK_RANGE) * 255)) : 255))
  const out = { width: width * ENLARGE, height: height * ENLARGE, pixels: new Uint8Array(width * height * ENLARGE ** 2) }
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const [sx, sy] = [Math.min(width - 1.001, x / ENLARGE), Math.min(height - 1.001, y / ENLARGE)]
      const at = Math.floor(sy) * width + Math.floor(sx)
      const [fx, fy] = [sx % 1, sy % 1]
      out.pixels[y * out.width + x] = (ink[at] * (1 - fx) + ink[at + 1] * fx) * (1 - fy) + (ink[at + width] * (1 - fx) + ink[at + width + 1] * fx) * fy
    }
  }
  return out
}

/** x and y: from 0 to 1 of the picture size. null = no text there. */
export async function findBurnedText(path: string, time: number, x: number, y: number): Promise<BurnedText | null> {
  const info = await probe(path)
  const { index, width = 0, height = 0 } = videoStream(info)
  const { fps } = info
  const scale = height / BASE_HEIGHT
  const clicked = Math.floor((time / 1000) * fps + 0.01)
  /** Half a frame earlier: rounded time stamps never skip a frame. */
  const read = (from: number, count: number, filter: string, format: string): Promise<Buffer> => ffmpeg([
    '-ss', String(Math.max(0, (from - 0.5) / fps)), '-i', path, '-map', `0:${index}`, '-frames:v', String(count),
    '-vf', filter, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', format, 'pipe:1'
  ])

  const bandTop = Math.max(0, Math.round((y - BAND) * height))
  const bandHeight = Math.min(height, Math.round((y + BAND) * height)) - bandTop
  const rgb = await read(clicked, 1, `crop=${width}:${bandHeight}:0:${bandTop}:exact=1`, 'rgb24')
  if (rgb.length < width * bandHeight * 3) return null
  const luma = new Uint8Array(width * bandHeight).map((_, i) => rgb[i * 3] * 0.299 + rgb[i * 3 + 1] * 0.587 + rgb[i * 3 + 2] * 0.114)
  const glyphs = textAt({ width, height: bandHeight, luma, rgb }, x * width, y * height - bandTop, scale)
  if (!glyphs.length) return null

  const padding = Math.round(PADDING * scale)
  const left = Math.max(0, Math.min(...glyphs.map((g) => g.left)) - padding)
  const top = Math.max(0, Math.min(...glyphs.map((g) => g.top)) - padding)
  const w = Math.min(width, Math.max(...glyphs.map((g) => g.right)) + padding) - left
  const h = Math.min(bandHeight, Math.max(...glyphs.map((g) => g.bottom)) + padding) - top
  const letters = new Uint8Array(w * h)
  for (const p of glyphs.flatMap((g) => g.pixels)) letters[(Math.floor(p / width) - top) * w + (p % width) - left] = 1
  const withOutline = extreme(letters, w, h, Math.max(1, Math.round(2 * scale)), Math.max)
  const points = [...withOutline.keys()].filter((i) => withOutline[i])

  const size = w * h
  const readBox = async (from: number, count: number): Promise<Buffer[]> => {
    const data = await read(from, count, `crop=${w}:${h}:${left}:${bandTop + top}:exact=1`, 'gray')
    return Array.from({ length: Math.floor(data.length / size) }, (_, i) => data.subarray(i * size, (i + 1) * size))
  }
  const chunk = Math.round(CHUNK_SECONDS * fps)
  const limit = Math.round(MAX_SECONDS * fps)
  const ahead = await readBox(clicked, chunk)
  const match = matcher(ahead[0], points)

  const findEnd = async (): Promise<number> => {
    for (let from = clicked, frames = ahead; from < clicked + limit; from += chunk, frames = await readBox(from, chunk)) {
      const gone = frames.findIndex((f) => match(f) < VISIBLE)
      if (gone >= 0) return from + gone
      if (frames.length < chunk) return from + frames.length
    }
    return clicked + limit
  }
  const findStart = async (): Promise<number> => {
    for (let to = clicked; to > 0 && to > clicked - limit; to -= chunk) {
      const from = Math.max(0, to - chunk)
      const before = (await readBox(from, to - from)).findLastIndex((f) => match(f) < VISIBLE)
      if (before >= 0) return from + before + 1
    }
    return Math.max(0, clicked - limit)
  }
  const [start, end] = await Promise.all([findStart(), findEnd()])
  if (((end - start) * 1000) / fps < MIN_LENGTH_MS) return null
  return {
    // Between two frames: rounding to 10 ms in .ass never moves the line by a frame.
    start: Math.max(0, Math.round(((start - 0.5) * 1000) / fps)), end: Math.round(((end - 0.5) * 1000) / fps),
    ...cleanPicture(ahead.slice(0, Math.max(1, end - clicked - 1)), withOutline, w, h)
  }
}
