import { type Doc, type Line, newLine, shownText } from '../../../shared/document'
import { layersOf } from '../../../shared/motion'
import { drawShape, isShape, type ShapeKind, turn, withAngle, withColor } from '../../../shared/shapes'
import { alignmentOf, baseOf, lookOf, pathOf, type Point, tagsOf, withLook, withPath } from '../../../shared/signs'
import { getStyles, playRes } from '../../../shared/styles'
import { numbers, splitPrefix } from '../../../shared/tags'
import { activeLine, edit, editor, groupOf, insertAndSelect, select } from './editor'
import { player } from './player'

const DEFAULT_MS = 2000
/** Parts of the frame. */
const NEW_SIZE = { width: 0.3, height: 0.2 }
const NEW_RADIUS = 0.2
/** Parts of the font size around the text. */
const PADDING = { x: 0.4, y: 0.12 }
const BACKGROUND = { color: '#000000', opacity: 0.7 }

/** Without the scale of the text style. */
const TAGS = '\\an7\\pos(0,0)\\fscx100\\fscy100\\bord0\\shad0\\p1'

export function shapeLine(patch: Partial<Line>, kind: ShapeKind, width: number, height: number, radius: number): Line {
  return newLine({ ...patch, text: `{${TAGS}}${drawShape(kind, width, height, radius)}` })
}

export function addShape(kind: ShapeKind): void {
  const { width, height } = playRes(editor.get().doc.head)
  const near = activeLine()
  const now = player.time()
  const start = player.frameStart()
  const isNow = near && near.start <= now && now < near.end
  const time = isNow ? { start: near.start, end: near.end } : { start, end: start + DEFAULT_MS }
  const [w, h] = [Math.round(width * NEW_SIZE.width), Math.round(height * NEW_SIZE.height)]
  const line = shapeLine({ ...time, style: near?.style ?? styleName() }, kind, w, h, h * NEW_RADIUS)
  const placed = withPath(line, { from: { x: width / 2, y: height / 2 }, to: null, times: [] })
  insertAndSelect([withColor(placed, 'fill', { color: '#FFFFFF', opacity: 1 })])
}

export const styleName = (): string => getStyles(editor.get().doc.head)[0]?.name ?? 'Default'

/** The size of the text as libass draws it, nearly: the browser measures the font. */
function textSize(l: Line, head: string): { width: number; height: number; fontSize: number } {
  const style = getStyles(head).find((s) => s.name === l.style) ?? {}
  const tags = tagsOf(l)
  const read = (name: string, fallback: string | undefined): string => tags.findLast((t) => t.name === name && t.value)?.value ?? fallback ?? ''
  const { fontSize, scaleX, scaleY } = baseOf(l, head)
  const context = document.createElement('canvas').getContext('2d')!
  const family = read('fn', style.fontname).replace(/^@/, '').replace(/["\\]/g, '')
  const measured = 100
  context.font = `${Number(read('i', style.italic)) ? 'italic ' : ''}${Number(read('b', style.bold)) ? 'bold ' : ''}${measured}px "${family}", Arial`
  const { fontBoundingBoxAscent, fontBoundingBoxDescent } = context.measureText('x')
  // A font size of .ass is the height of the whole row.
  const scale = fontSize / (fontBoundingBoxAscent + fontBoundingBoxDescent)
  const spacing = Number(read('fsp', style.spacing)) || 0
  const rows = splitPrefix(shownText(l), l.orig ?? l.text)[1].replace(/\{[^}]*\}/g, '').replace(/\\h/g, ' ').split(/\\N/)
  const widths = rows.map((r) => (context.measureText(r.trim()).width * scale + spacing * r.trim().length) * scaleX / 100)
  // Long text without a position wraps at the margins.
  const free = playRes(head).width - [l.marginL, l.marginR].reduce((sum, m, i) => sum + (Number(m) || Number(style[i ? 'marginr' : 'marginl']) || 0), 0)
  const count = widths.reduce((sum, w) => sum + Math.max(1, Math.ceil(w / free)), 0)
  return { width: Math.min(free, Math.max(...widths)), height: (count * fontSize * scaleY) / 100, fontSize: (fontSize * scaleY) / 100 }
}

export const hasText = (line: Line): boolean =>
  !isShape(line) && !!splitPrefix(shownText(line), line.orig ?? line.text)[1].replace(/\{[^}]*\}|\\[Nnh]|\s/g, '')

/** null when the selected line has no text. */
export function textForBackground(): Line | null {
  const line = activeLine()
  return line && hasText(line) ? line : null
}

export function addBackground(): void {
  const line = textForBackground()
  if (!line) return
  const { shapes, add } = backgroundOf(line)
  edit(add)
  select(shapes)
}

/** Follows the position, the motion and the fades of the text. "add" puts it under the text. */
export function backgroundOf(line: Line): { shapes: Line[]; add: (doc: Doc) => Doc } {
  const { head, lines } = editor.get().doc
  const group = groupOf(line.id)?.lines ?? [line]
  const layers = layersOf(group)
  const parts = layers?.find((row) => row.some((l) => l.id === line.id)) ?? [{ ...line, start: Math.min(...group.map((l) => l.start)), end: Math.max(...group.map((l) => l.end)) }]
  const size = textSize(line, head)
  const [width, height] = [size.width + size.fontSize * PADDING.x * 2, size.height + size.fontSize * PADDING.y * 2]
  const low = Math.min(...group.map((l) => Number(l.layer) || 0))
  const ids = new Set(group.map((l) => l.id))
  // A drawing on the layer of the text would hide a background from the layer below.
  const isCovered = lines.some((l) => !l.comment && !ids.has(l.id) && isShape(l) && (Number(l.layer) || 0) === low && parts.some((p) => l.start < p.end && p.start < l.end))
  const hasRoom = low > 0 && !isCovered
  const shapes = parts.map((l) => {
    const { angle } = baseOf(l, head)
    const align = alignmentOf(l, head) - 1
    const middle = turn({ x: (size.width / 2) * (1 - (align % 3)), y: (size.height / 2) * (Math.floor(align / 3) - 1) }, angle)
    const origin = numbers(tagsOf(l).find((t) => t.name === 'org')?.value ?? '')
    const by = (p: Point): Point => {
      if (origin.length < 2) return { x: p.x + middle.x, y: p.y + middle.y }
      const place = turn({ x: p.x - origin[0], y: p.y - origin[1] }, angle)
      return { x: origin[0] + place.x + middle.x, y: origin[1] + place.y + middle.y }
    }
    const path = pathOf(l, head)
    const shape = shapeLine({ start: l.start, end: l.end, style: l.style, layer: String(hasRoom ? low - 1 : low) }, 'round', width, height, height * NEW_RADIUS)
    const placed = withColor(withPath(shape, { ...path, from: by(path.from), to: path.to && by(path.to) }), 'fill', BACKGROUND)
    const { fadeIn, fadeOut } = lookOf(l, head)
    const faded = fadeIn || fadeOut ? withLook(placed, head, { fadeIn, fadeOut }) : placed
    return angle || baseOf(faded, head).angle ? withAngle(faded, angle) : faded
  })
  // On one layer the later line is on top, so the text goes one layer up.
  const raise = (doc: Doc): Doc => (hasRoom ? doc : { ...doc, lines: doc.lines.map((l) => (ids.has(l.id) ? { ...l, layer: String((Number(l.layer) || 0) + 1) } : l)) })
  // After the lines with the same start: a cover among them must not hide the plate.
  const add = (doc: Doc): Doc => {
    const next = raise(doc)
    return { ...next, lines: shapes.reduce((all, shape) => {
      const later = all.findIndex((l) => l.start > shape.start)
      const at = later < 0 ? all.length : later
      return [...all.slice(0, at), shape, ...all.slice(at)]
    }, next.lines) }
  }
  return { shapes, add }
}
