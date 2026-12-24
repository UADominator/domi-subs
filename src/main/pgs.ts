import { crc32, deflateSync } from 'node:zlib'
import { PICTURE_MARGIN as MARGIN } from '../shared/tracks'

interface Bitmap { width: number; height: number; indexes: Uint8Array }
interface Crop { left: number; top: number; width: number; height: number }
/** crop = the only part of the object that the disc shows. */
interface Placement { object: number; x: number; y: number; crop: Crop | null }
type Shape = Placement & Bitmap

/** One picture from Blu-ray subtitles (PGS). Pixels are grey: dark text on white, ready for recognition. */
export interface Picture {
  start: number; end: number; x: number; y: number; width: number; height: number; screenWidth: number; screenHeight: number; pixels: Uint8Array
  shapes: Shape[]
  /** Y, Cr, Cb and alpha for each of the 256 colours. */
  palette: Uint8Array
}

const SEGMENT = { palette: 0x14, object: 0x15, composition: 0x16, end: 0x80 }
const HEADER = 13
const FIRST_PART = 0x80
const LAST_PART = 0x40
const EPOCH_MASK = 0xc0
const CROPPED = 0x80
/** Time stamps count 90 per millisecond. */
const TICKS = 90

function decodeRuns(data: Buffer, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height)
  let at = 0
  let i = 0
  let row = 0
  while (i < data.length && row < height) {
    let color = data[i++]
    let length = 1
    if (color === 0) {
      const flags = data[i++]
      if (flags === 0) { at = ++row * width; continue }
      length = flags & 0x3f
      if (flags & 0x40) length = (length << 8) | data[i++]
      if (flags & 0x80) color = data[i++]
    }
    out.fill(color, at, Math.min(at + length, out.length))
    at += length
  }
  return out
}

/** Letters are light with a dark outline: brightness alone separates them. */
function draw(places: Placement[], bitmaps: Map<number, Bitmap>, ink: Uint8Array): Pick<Picture, 'x' | 'y' | 'width' | 'height' | 'pixels'> | null {
  const parts = places.flatMap((p) => { const b = bitmaps.get(p.object); return b ? [{ ...p, ...b, part: shownPart({ ...p, ...b }) }] : [] })
  if (!parts.length) return null
  const x = Math.min(...parts.map((p) => p.x)) - MARGIN
  const y = Math.min(...parts.map((p) => p.y)) - MARGIN
  const width = Math.max(...parts.map((p) => p.x + p.part.width)) + MARGIN - x
  const height = Math.max(...parts.map((p) => p.y + p.part.height)) + MARGIN - y
  const pixels = new Uint8Array(width * height).fill(255)
  for (const p of parts) {
    for (let row = 0; row < p.part.height; row++) {
      for (let column = 0; column < p.part.width; column++) {
        pixels[(p.y - y + row) * width + p.x - x + column] = 255 - ink[p.indexes[(p.part.top + row) * p.width + p.part.left + column]]
      }
    }
  }
  return { x, y, width, height, pixels }
}

const isSameShape = (a: Shape[], b: Shape[]): boolean => a.length === b.length && a.every((p, i) =>
  p.x === b[i].x && p.y === b[i].y && p.width === b[i].width && p.height === b[i].height && Buffer.compare(p.indexes, b[i].indexes) === 0)

const shownPart = ({ crop, width, height }: Shape): Crop => {
  if (!crop) return { left: 0, top: 0, width, height }
  const left = Math.min(crop.left, width)
  const top = Math.min(crop.top, height)
  return { left, top, width: Math.min(crop.width, width - left), height: Math.min(crop.height, height - top) }
}

/** Both lists have the same shapes: only the shown parts can differ. Another origin of the crop puts other content at the same place. */
const isCovered = (inner: Shape[], outer: Shape[]): boolean => inner.every((s, i) => {
  const a = shownPart(s)
  const b = shownPart(outer[i])
  return a.left === b.left && a.top === b.top && a.width <= b.width && a.height <= b.height
})

const inkOf = (pixels: Uint8Array): number => pixels.reduce((sum, v) => sum + 255 - v, 0)

export function readPgs(file: Buffer): Picture[] {
  const pictures: Picture[] = []
  const palettes = new Map<number, { ink: Uint8Array; colors: Uint8Array }>()
  const bitmaps = new Map<number, Bitmap>()
  let parts: { id: number; width: number; height: number; data: Buffer[] } | null = null
  let composition: { time: number; screenWidth: number; screenHeight: number; palette: number; places: Placement[] } | null = null

  for (let i = 0; i + HEADER <= file.length;) {
    const time = file.readUInt32BE(i + 2) / TICKS
    const type = file[i + 10]
    const body = file.subarray(i + HEADER, i + HEADER + file.readUInt16BE(i + 11))
    i += HEADER + body.length

    if (type === SEGMENT.palette) {
      const { ink, colors } = palettes.get(body[0]) ?? { ink: new Uint8Array(256), colors: new Uint8Array(256 * 4) }
      for (let k = 2; k + 5 <= body.length; k += 5) {
        ink[body[k]] = (body[k + 1] * body[k + 4]) / 255
        colors.set(body.subarray(k + 1, k + 5), body[k] * 4)
      }
      palettes.set(body[0], { ink, colors })
    } else if (type === SEGMENT.object) {
      if (body[3] & FIRST_PART) {
        parts = { id: body.readUInt16BE(0), width: body.readUInt16BE(7), height: body.readUInt16BE(9), data: [body.subarray(11)] }
      } else parts?.data.push(body.subarray(4))
      if (parts && body[3] & LAST_PART) {
        const { id, width, height, data } = parts
        bitmaps.set(id, { width, height, indexes: decodeRuns(Buffer.concat(data), width, height) })
        parts = null
      }
    } else if (type === SEGMENT.composition) {
      if (body[7] & EPOCH_MASK) { bitmaps.clear(); palettes.clear() }
      const places: Placement[] = []
      for (let k = 0, p = 11; k < body[10]; k++) {
        const isCropped = body[p + 3] & CROPPED
        const crop = isCropped ? { left: body.readUInt16BE(p + 8), top: body.readUInt16BE(p + 10), width: body.readUInt16BE(p + 12), height: body.readUInt16BE(p + 14) } : null
        places.push({ object: body.readUInt16BE(p), x: body.readUInt16BE(p + 4), y: body.readUInt16BE(p + 6), crop })
        p += isCropped ? 16 : 8
      }
      composition = { time, screenWidth: body.readUInt16BE(0), screenHeight: body.readUInt16BE(2), palette: body[9], places }
    } else if (type === SEGMENT.end && composition) {
      const last = pictures.at(-1)
      const { screenWidth, screenHeight } = composition
      const { ink, colors } = palettes.get(composition.palette) ?? { ink: new Uint8Array(256), colors: new Uint8Array(256 * 4) }
      const picture = draw(composition.places, bitmaps, ink)
      const next = composition.places.flatMap((p) => { const b = bitmaps.get(p.object); return b ? [{ ...p, ...b }] : [] })
      const isOpen = last?.end === Infinity
      if (isOpen && picture && isSameShape(last.shapes, next) && (isCovered(last.shapes, next) || isCovered(next, last.shapes))) {
        // The disc can open a line step by step.
        const isLarger = !isCovered(next, last.shapes)
        // A refresh or a step of a fade: the clearest picture is the best one for reading.
        const isClearer = isCovered(last.shapes, next) && inkOf(picture.pixels) > inkOf(last.pixels)
        if (isLarger || isClearer) Object.assign(last, picture, { shapes: next, palette: colors.slice() })
      } else if (isOpen) last.end = composition.time
      if (picture && !(isOpen && last.end === Infinity)) {
        // The next pictures can change the same palette.
        pictures.push({ ...picture, screenWidth, screenHeight, shapes: next, palette: colors.slice(), start: composition.time, end: Infinity })
      }
      composition = null
    }
  }
  return pictures.filter((p) => p.end !== Infinity && p.end > p.start)
}

/** Colour types of the PNG format. */
const GREY = 0
const INDEXED = 3

/** One byte per pixel. */
function encodePng(width: number, height: number, pixels: Uint8Array, colorType: number, colors: [type: string, data: Buffer][] = []): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const content = Buffer.concat([Buffer.from(type), data])
    const box = Buffer.alloc(8)
    box.writeUInt32BE(data.length, 0)
    box.writeUInt32BE(crc32(content), 4)
    return Buffer.concat([box.subarray(0, 4), content, box.subarray(4)])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = colorType
  // Each row starts with a filter byte: 0 = no filter.
  const rows = Buffer.alloc((width + 1) * height)
  for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1)
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Buffer.concat([signature, chunk('IHDR', header), ...colors.map(([type, data]) => chunk(type, data)), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

export const toPng = ({ width, height, pixels }: Pick<Picture, 'width' | 'height' | 'pixels'>): Buffer => encodePng(width, height, pixels, GREY)

/** The format keeps this colour transparent. */
const TRANSPARENT = 255
/** Up to this height a video uses the colours of standard definition. */
const SD_HEIGHT = 576

/** The picture as a disc player shows it. */
export function toColorPng({ x, y, width, height, screenHeight, shapes, palette }: Picture): Buffer {
  const pixels = new Uint8Array(width * height).fill(TRANSPARENT)
  for (const s of shapes) {
    const part = shownPart(s)
    for (let row = 0; row < part.height; row++) {
      const from = (part.top + row) * s.width + part.left
      pixels.set(s.indexes.subarray(from, from + part.width), (s.y - y + row) * width + s.x - x)
    }
  }
  const [red, blue] = screenHeight <= SD_HEIGHT ? [0.299, 0.114] : [0.2126, 0.0722]
  const rgb = new Uint8ClampedArray(256 * 3)
  const alpha = Buffer.alloc(256)
  for (let i = 0; i < 256; i++) {
    const [luma, cr, cb, a] = palette.subarray(i * 4, i * 4 + 4)
    // Limited range: 16-235 for the brightness, 16-240 for the colour.
    const light = ((luma - 16) * 255) / 219
    const r = light + (2 * (1 - red) * (cr - 128) * 255) / 224
    const b = light + (2 * (1 - blue) * (cb - 128) * 255) / 224
    rgb.set([r, (light - red * r - blue * b) / (1 - red - blue), b], i * 3)
    alpha[i] = i === TRANSPARENT ? 0 : a
  }
  return encodePng(width, height, pixels, INDEXED, [['PLTE', Buffer.from(rgb)], ['tRNS', alpha]])
}
