import { type Line, shownText } from './document'
import { readAnimation, withoutAnimated } from './motion'
import { alignmentOf, baseOf, editTags, pathOf, type Point, pointAt, setTag, shiftSign, type SignPath, tagsOf, withPath } from './signs'
import { getStyles, opacityOf, playRes, toHex, withHex } from './styles'
import { isDrawing, num, numbers, splitPrefix, type Tag } from './tags'

/** Drawings (\p). An editable one is centred on its position: the sign tools work around its middle. */

export const SHAPE_KINDS = ['rect', 'round', 'ellipse'] as const
export type ShapeKind = (typeof SHAPE_KINDS)[number]

export interface Shape {
  center: Point
  /** On the screen, before the rotation. */
  width: number
  height: number
  angle: number
  /** null = a free form. */
  kind: ShapeKind | null
  radius: number
  /** Without the scale of the line. */
  drawn: { width: number; height: number; radius: number }
}

/** The part of a circle radius that makes a curve look round. */
const CURVE = 0.5523
/** Files round the points. */
const SAME = 0.6
export const MIN_SIZE = 4

const COMMANDS = /^\s*m[\s\d.+\-mnlbspc]*$/i
const CLIP_BOX = /^\([-\d.\s,]+\)$/
const isClip = (name: string): boolean => /^i?clip$/.test(name)
const holdsClip = (t: Tag): boolean => isClip(t.name) || (t.name === 't' && /\\i?clip/.test(t.value))
/** Neighbour frames can overlap by the 10 ms rounding of .ass times. */
const TOUCH_MS = 15
/** Animation holds a picture for up to 6 frames. A longer line stands still. */
const HOLD_MS = 300
/** A shorter line is a frame of a motion of any speed. */
const FRAME_MS = 100
/** The time from the start of a line to the middle of a held picture is short by half a video frame. */
const ONE_FRAME_MS = 50
/** The longest step between held pictures, a part of the screen width. */
const HOLD_STEP = 0.05

export const isShape = (l: Line): boolean => isDrawing(l.orig ?? l.text)

const bodyOf = (l: Line): string => splitPrefix(shownText(l), l.orig ?? l.text)[1].replace(/\{\\p0\}\s*$/, '')

/** The original gets the same drawing, as it does with tags. */
function withBody(l: Line, body: string): Line {
  const swap = (text: string): string => splitPrefix(text, l.orig ?? l.text)[0] + body
  return { ...l, text: l.text || l.orig === null ? swap(l.text) : '', orig: l.orig === null ? null : swap(l.orig) }
}

/** Every command takes whole points, so x and y alternate. */
function mapPoints(body: string, change: (p: Point) => Point): string {
  const values = numbers(body)
  const points = Array.from({ length: Math.floor(values.length / 2) }, (_, i) => change({ x: values[i * 2], y: values[i * 2 + 1] }))
  const next = points.flatMap((p) => [p.x, p.y])
  let at = 0
  return body.trim().replace(/-?(?:\d+(?:\.\d+)?|\.\d+)/g, (old) => (at < next.length ? num(next[at++]) : old))
}

interface Box { x: number; y: number; width: number; height: number }

/** libass aligns by the control points too. null = not a plain drawing. */
function boxOf(body: string): Box | null {
  const values = numbers(body)
  if (!COMMANDS.test(body) || values.length < 4) return null
  const xs = values.filter((_, i) => i % 2 === 0)
  const ys = values.filter((_, i) => i % 2)
  const [x, y] = [Math.min(...xs), Math.min(...ys)]
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

/** Centred on 0,0. */
export function drawShape(kind: ShapeKind, width: number, height: number, radius = 0): string {
  const [w, h] = [width / 2, height / 2]
  const row = (...values: (string | number)[]): string => values.map((v) => (typeof v === 'number' ? num(v) : v)).join(' ')
  if (kind === 'rect') return row('m', -w, -h, 'l', w, -h, w, h, -w, h)
  const [rx, ry] = kind === 'ellipse' ? [w, h] : [Math.min(radius, w, h), Math.min(radius, w, h)]
  const [cx, cy] = [rx * (1 - CURVE), ry * (1 - CURVE)]
  return row('m', -w + rx, -h, 'l', w - rx, -h, 'b', w - cx, -h, w, -h + cy, w, -h + ry, 'l', w, h - ry, 'b', w, h - cy, w - cx, h, w - rx, h,
    'l', -w + rx, h, 'b', -w + cx, h, -w, h - cy, -w, h - ry, 'l', -w, -h + ry, 'b', -w, -h + cy, -w + cx, -h, -w + rx, -h)
}

function kindOf(body: string, { x, y, width, height }: Box): { kind: ShapeKind | null; radius: number } {
  const own = numbers(body)
  const letters = (text: string): string => text.replace(/[^a-z]/gi, '')
  const isSame = (other: string): boolean => {
    const values = numbers(other)
    return letters(other) === letters(body) && values.length === own.length &&
      values.every((v, i) => Math.abs(v + (i % 2 ? y + height / 2 : x + width / 2) - own[i]) < SAME)
  }
  const radius = own[0] - x
  if (isSame(drawShape('rect', width, height))) return { kind: 'rect', radius: 0 }
  if (isSame(drawShape('ellipse', width, height))) return { kind: 'ellipse', radius: 0 }
  return isSame(drawShape('round', width, height, radius)) ? { kind: 'round', radius } : { kind: null, radius: 0 }
}

/** A positive angle of .ass turns against the clock. */
export function turn({ x, y }: Point, angle: number): Point {
  const [sin, cos] = [Math.sin((angle * Math.PI) / 180), Math.cos((angle * Math.PI) / 180)]
  return { x: x * cos + y * sin, y: y * cos - x * sin }
}

/** From the position of the line to the middle of the drawing, and the size of one unit of the drawing. */
function placeOf(l: Line, head: string, box: Box): { offset: Point; unitX: number; unitY: number; detail: number } {
  const { scaleX, scaleY, angle } = baseOf(l, head)
  const detail = 2 ** (Number(tagsOf(l).findLast((t) => t.name === 'p')?.value || 1) - 1)
  const [unitX, unitY] = [scaleX / 100 / detail, scaleY / 100 / detail]
  const align = alignmentOf(l, head) - 1
  const offset = {
    x: (box.x + box.width * (0.5 - (align % 3) / 2)) * unitX,
    y: (box.y + box.height * (0.5 - (2 - Math.floor(align / 3)) / 2)) * unitY
  }
  const place = pathOf(l, head).from
  const origin = numbers(tagsOf(l).find((t) => t.name === 'org')?.value ?? '')
  if (origin.length < 2) return { offset: turn(offset, angle), unitX, unitY, detail }
  const turned = turn({ x: place.x + offset.x - origin[0], y: place.y + offset.y - origin[1] }, angle)
  return { offset: { x: origin[0] + turned.x - place.x, y: origin[1] + turned.y - place.y }, unitX, unitY, detail }
}

/** At the start of the line. null = the drawing has tags inside. */
export function readShape(l: Line, head: string): Shape | null {
  const body = bodyOf(l)
  const box = boxOf(body)
  if (!box) return null
  const { offset, unitX, unitY, detail } = placeOf(l, head, box)
  const { from } = pathOf(l, head)
  const { kind, radius } = kindOf(body, box)
  return {
    center: { x: from.x + offset.x, y: from.y + offset.y }, width: box.width * unitX, height: box.height * unitY,
    angle: baseOf(l, head).angle, kind, radius: radius * unitX,
    drawn: { width: box.width / detail, height: box.height / detail, radius: radius / detail }
  }
}

const isCentred = (l: Line, { x, y, width, height }: Box): boolean => {
  const tags = tagsOf(l)
  return Math.abs(x + width / 2) < SAME && Math.abs(y + height / 2) < SAME && !tags.some((t) => t.name === 'org') &&
    tags.findLast((t) => t.name === 'p')?.value === '1' && tags.some((t) => t.name === 'an' && t.value === '7')
}

/** Around these the middle of the drawing is not a fixed place. */
const TILT = ['frx', 'fry', 'fax', 'fay']
const MOVES_MIDDLE = /\\(fsc|fr|fa[xy]|org)/

/** The same picture with the middle of the drawing at its position. null = it cannot be written like this. */
export function centred(l: Line, head: string): Line | null {
  const body = bodyOf(l)
  const box = boxOf(body)
  if (!box) return null
  if (isCentred(l, box)) return l
  const tags = tagsOf(l)
  const path = pathOf(l, head)
  const turnsAround = tags.some((t) => t.name === 'org') && baseOf(l, head).angle !== 0
  if (tags.some((t) => TILT.includes(t.name) || (t.name === 'pbo' && Number(t.value)) || (t.name === 't' && MOVES_MIDDLE.test(t.value))) || (turnsAround && path.to)) return null
  const { offset } = placeOf(l, head, box)
  const detail = 2 ** (Number(tags.findLast((t) => t.name === 'p')?.value || 1) - 1)
  const by = (p: Point): Point => ({ x: p.x + offset.x, y: p.y + offset.y })
  const placed = withPath(l, { ...path, from: by(path.from), to: path.to && by(path.to) })
  const clean = editTags(placed, (all) => setTag(setTag(all.filter((t) => !['a', 'org', 'pbo'].includes(t.name)), 'an', '7'), 'p', '1'))
  return withBody(clean, mapPoints(body, (p) => ({ x: (p.x - box.x - box.width / 2) / detail, y: (p.y - box.y - box.height / 2) / detail })))
}

/** Also the clips inside animations. "time" is the moment in the line when the clip is whole. */
const mapClips = (l: Line, change: (box: string, time: number) => string): Line => editTags(l, (tags) => tags.map((t) => {
  if (t.name === 't') {
    const length = l.end - l.start
    // libass reads an end of 0 as "the whole line".
    const time = readAnimation(t, length).times[1] || length
    return { ...t, value: t.value.replace(/(\\i?clip)(\([-\d.\s,]+\))/g, (_, name, box) => name + change(box, time)) }
  }
  return isClip(t.name) && CLIP_BOX.test(t.value) ? { ...t, value: change(t.value, 0) } : t
}))

/** "scale" is for the own axes of the shape. "by" moves the middle. A rectangular clip keeps its place in the shape. Takes a centred shape. */
export function resizeShape(l: Line, head: string, scale: Point, by: Point = { x: 0, y: 0 }): Line {
  const old = bodyOf(l)
  const box = boxOf(old)
  if (!box) return l
  const { kind, radius } = kindOf(old, box)
  const body = kind
    ? drawShape(kind, box.width * scale.x, box.height * scale.y, radius)
    : mapPoints(old, (p) => ({ x: p.x * scale.x, y: p.y * scale.y }))
  const moved = by.x || by.y ? shiftSign(withBody(l, body), head, by) : withBody(l, body)
  const path = pathOf(moved, head)
  const { angle } = baseOf(l, head)
  const scaled = (p: Point, { x, y }: Point): Point => {
    const own = turn({ x: p.x - x, y: p.y - y }, -angle)
    const next = turn({ x: own.x * scale.x, y: own.y * scale.y }, angle)
    return { x: x + next.x, y: y + next.y }
  }
  return mapClips(moved, (clip, time) => {
    const [left, top, right, bottom] = numbers(clip)
    if (bottom === undefined) return clip
    const middle = pointAt(path, l, l.start + time)
    // A clip has no angle: it takes the box around its turned corners.
    const corners = [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }].map((p) => scaled(p, middle))
    const [xs, ys] = [corners.map((p) => p.x), corners.map((p) => p.y)]
    return `(${[Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(num).join(',')})`
  })
}

/** Takes a centred shape. The radius is without the scale of the line. */
export function redrawShape(l: Line, kind: ShapeKind, radius: number): Line {
  const box = boxOf(bodyOf(l))
  return box ? withBody(l, drawShape(kind, box.width, box.height, radius)) : l
}

/**
 * One shape: parts and frames with the same drawing that follow one another,
 * and layers at one place and time with another layer number or clip.
 * "splitsJumps" = after a jump, a line that is too long for a held picture is another shape. A step of a motion is not a jump:
 * merged frames have one between their lines.
 */
export function shapesOf(lines: Line[], head: string, splitsJumps = false): Line[][] {
  if (!lines[0] || !isShape(lines[0])) return [lines]
  interface Found { lines: Line[]; path: SignPath; last: Line; end: number; ends: Map<string, number> }
  interface Part { line: Line; path: SignPath; body: string; layer: string }
  const shapes: Found[] = []
  const byBody = new Map<string, Found[]>()
  const owners = new Map<Line, Found>()
  const heldStep = playRes(head).width * HOLD_STEP
  const lengthOf = (l: Line): number => l.end - l.start
  /** The longest motion step at this side, 0 = stands still. */
  const stepOf = (path: SignPath, l: Line, side: 'start' | 'end'): number => {
    if (!path.to) return 0
    const [from, to] = path.times.length === 2 && path.times[1] > path.times[0] ? path.times : [0, lengthOf(l)]
    // The motion of merged frames starts and ends in the middle of a held picture.
    const held = 2 * (side === 'start' ? from : lengthOf(l) - to)
    if (held > HOLD_MS) return 0
    return (Math.hypot(path.to.x - path.from.x, path.to.y - path.from.y) / (to - from || 1)) * Math.max(FRAME_MS, held + ONE_FRAME_MS)
  }
  /** Infinity = the line is not a part of this shape. */
  const distance = (s: Found, { line: l, path, layer }: Part): number => {
    if ((s.ends.get(layer) ?? 0) - l.start > TOUCH_MS) return Infinity
    const [last, place] = [pointAt(s.path, s.last, l.start), pointAt(path, l, l.start)]
    const away = Math.hypot(last.x - place.x, last.y - place.y)
    const shortest = Math.min(lengthOf(s.last), lengthOf(l))
    const isApart = splitsJumps && shortest >= FRAME_MS &&
      away - SAME > Math.max(stepOf(s.path, s.last, 'end'), stepOf(path, l, 'start'), shortest < HOLD_MS ? heldStep : 0)
    return away < SAME || (!isApart && Math.abs(s.end - l.start) <= TOUCH_MS) ? away : Infinity
  }
  const add = (s: Found, { line: l, path, layer }: Part): void => {
    owners.set(l, s)
    s.path = path
    s.last = l
    s.end = Math.max(s.end, l.end)
    s.ends.set(layer, Math.max(s.ends.get(layer) ?? 0, l.end))
  }
  const sorted = [...lines].sort((a, b) => a.start - b.start)
  for (let at = 0; at < sorted.length;) {
    const { start } = sorted[at]
    const now: Part[] = []
    let end = Infinity
    for (let l = sorted[at]; l && l.start - start <= TOUCH_MS && (l.start === start || l.start < end); l = sorted[++at]) {
      now.push({ line: l, path: pathOf(l, head), body: bodyOf(l), layer: [l.layer, ...tagsOf(l).filter(holdsClip).map((t) => t.value)].join() })
      end = Math.min(end, l.end)
    }
    // The nearest pairs first: a new shape must not take the next frame of another one.
    const pairs = now.flatMap((part) => (byBody.get(part.body) ?? []).map((shape) => ({ part, shape, away: distance(shape, part) })))
    for (const { part, shape } of pairs.filter((p) => p.away < Infinity).sort((a, b) => a.away - b.away)) {
      if (!owners.has(part.line) && distance(shape, part) < Infinity) add(shape, part)
    }
    for (const part of now.filter((p) => !owners.has(p.line))) {
      const same = byBody.get(part.body) ?? []
      let shape = same.find((s) => distance(s, part) < Infinity)
      if (!shape) {
        shape = { lines: [], path: part.path, last: part.line, end: 0, ends: new Map() }
        shapes.push(shape)
        byBody.set(part.body, [...same, shape])
      }
      add(shape, part)
    }
  }
  for (const l of sorted) owners.get(l)!.lines.push(l)
  return shapes.map((s) => s.lines)
}

export type Paint = 'fill' | 'border'
const PAINTS = { fill: { names: ['1c', 'c'], alpha: '1a', field: 'primarycolour' }, border: { names: ['3c'], alpha: '3a', field: 'outlinecolour' } }

/** "color" is "#RRGGBB", "opacity" is from 0 to 1. */
export interface Color { color: string; opacity: number }

export function colorOf(l: Line, head: string, paint: Paint): Color {
  const { names, alpha, field } = PAINTS[paint]
  const own = getStyles(head).find((s) => s.name === l.style)?.[field] ?? '&H0'
  const tags = tagsOf(l)
  const color = tags.findLast((t) => names.includes(t.name) && t.value)?.value
  const hidden = tags.findLast((t) => (t.name === alpha || t.name === 'alpha') && t.value)?.value
  return { color: toHex(color ?? own), opacity: hidden ? 1 - parseInt(hidden.replace(/[&H]/gi, ''), 16) / 255 : opacityOf(own) }
}

export function withColor(l: Line, paint: Paint, patch: Partial<Color>): Line {
  const { names, alpha } = PAINTS[paint]
  return editTags(l, (tags) => {
    const colored = patch.color === undefined ? tags
      : setTag(tags.filter((t) => !names.includes(t.name)), names[0], `&H${withHex('&H0', patch.color).slice(4)}&`)
    if (patch.opacity === undefined) return colored
    const hidden = Math.round((1 - Math.min(1, Math.max(0, patch.opacity))) * 255).toString(16).toUpperCase().padStart(2, '0')
    return setTag(colored.filter((t) => t.name !== alpha), alpha, `&H${hidden}&`)
  })
}

export type Edge = 'bord' | 'blur'
export const edgeOf = (l: Line, head: string, name: Edge): number => {
  const own = tagsOf(l).findLast((t) => t.name === name)
  return (own && numbers(own.value)[0]) ?? (name === 'bord' ? Number(getStyles(head).find((s) => s.name === l.style)?.outline) || 0 : 0)
}
export const withEdge = (l: Line, name: Edge, value: number): Line => editTags(l, (tags) => setTag(tags, name, num(Math.max(0, value))))

export const withAngle = (l: Line, angle: number): Line => editTags(l, (tags) => setTag(tags.filter((t) => t.name !== 'fr'), 'frz', num(angle)))

export const hasClip = (l: Line): boolean => tagsOf(l).some(holdsClip)
export const withoutClip = (l: Line): Line => editTags(withoutAnimated(l, isClip), (tags) => tags.filter((t) => !isClip(t.name)))
/** Parts on screen together with different clips, for example the strips of a gradient. Without the clips they would cover each other. */
export function isStriped(lines: Line[]): boolean {
  const cut = lines.map((l) => ({ start: l.start, end: l.end, clip: tagsOf(l).filter(holdsClip).map((t) => t.value).join() })).sort((a, b) => a.start - b.start)
  return cut.some((a, i) => {
    for (const b of cut.slice(i + 1)) {
      if (b.start >= a.end) return false
      if (b.clip !== a.clip) return true
    }
    return false
  })
}

/** How far all layers move when the first one gets this number. They stay apart. */
export function layerStep(lines: Line[], to: number): number {
  const own = lines.map((l) => Number(l.layer) || 0)
  return Math.max(to - own[0], -Math.min(...own))
}
