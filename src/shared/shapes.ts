import { type Line, shownText } from './document'
import { alignmentOf, baseOf, editTags, pathOf, type Point, setTag, shiftSign, tagsOf, withPath } from './signs'
import { getStyles, opacityOf, toHex, withHex } from './styles'
import { isDrawing, num, numbers, splitPrefix } from './tags'

/** Drawings (\p). An editable one is centred on its position, so the tools for signs move, turn and scale it around its middle. */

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
}

/** The part of a circle radius that makes a curve look round. */
const CURVE = 0.5523
/** Files round the points. */
const SAME = 0.6
export const MIN_SIZE = 4

const COMMANDS = /^\s*m[\s\d.+\-mnlbspc]*$/i
const CLIP_BOX = /^\([-\d.\s,]+\)$/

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
function placeOf(l: Line, head: string, box: Box): { offset: Point; unitX: number; unitY: number } {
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
  if (origin.length < 2) return { offset: turn(offset, angle), unitX, unitY }
  const turned = turn({ x: place.x + offset.x - origin[0], y: place.y + offset.y - origin[1] }, angle)
  return { offset: { x: origin[0] + turned.x - place.x, y: origin[1] + turned.y - place.y }, unitX, unitY }
}

/** At the start of the line. null = the drawing has tags inside. */
export function readShape(l: Line, head: string): Shape | null {
  const body = bodyOf(l)
  const box = boxOf(body)
  if (!box) return null
  const { offset, unitX, unitY } = placeOf(l, head, box)
  const { from } = pathOf(l, head)
  const { kind, radius } = kindOf(body, box)
  return {
    center: { x: from.x + offset.x, y: from.y + offset.y }, width: box.width * unitX, height: box.height * unitY,
    angle: baseOf(l, head).angle, kind, radius: radius * unitX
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

/** "by" moves the middle. A rectangular clip keeps its place in the shape. Takes a centred shape. */
export function resizeShape(l: Line, head: string, size: { width: number; height: number }, by: Point = { x: 0, y: 0 }): Line {
  const old = readShape(l, head)
  const box = boxOf(bodyOf(l))
  if (!old || !box || !old.width || !old.height) return l
  const [scaleX, scaleY] = [Math.max(MIN_SIZE, size.width) / old.width, Math.max(MIN_SIZE, size.height) / old.height]
  const body = old.kind
    ? drawShape(old.kind, box.width * scaleX, box.height * scaleY, (old.radius * box.width) / old.width)
    : mapPoints(bodyOf(l), (p) => ({ x: p.x * scaleX, y: p.y * scaleY }))
  const moved = by.x || by.y ? shiftSign(withBody(l, body), head, by) : withBody(l, body)
  const { x, y } = pathOf(moved, head).from
  return editTags(moved, (tags) => tags.map((t) => (/^i?clip$/.test(t.name) && CLIP_BOX.test(t.value)
    ? { ...t, value: `(${numbers(t.value).map((v, i) => num(i % 2 ? y + (v - y) * scaleY : x + (v - x) * scaleX)).join(',')})` } : t)))
}

/** Takes a centred shape. */
export function redrawShape(l: Line, head: string, kind: ShapeKind, radius: number): Line {
  const old = readShape(l, head)
  const box = boxOf(bodyOf(l))
  return old && box ? withBody(l, drawShape(kind, box.width, box.height, (radius * box.width) / (old.width || 1))) : l
}

/** Different drawings of one group are different shapes. Parts and frames of one shape have the same drawing. */
export function shapesOf(lines: Line[]): Line[][] {
  if (!lines[0] || !isShape(lines[0])) return [lines]
  const shapes = new Map<string, Line[]>()
  for (const l of lines) shapes.set(bodyOf(l), [...(shapes.get(bodyOf(l)) ?? []), l])
  return [...shapes.values()]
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

export const hasClip = (l: Line): boolean => tagsOf(l).some((t) => /^i?clip$/.test(t.name))
export const withoutClip = (l: Line): Line => editTags(l, (tags) => tags.filter((t) => !/^i?clip$/.test(t.name)))
