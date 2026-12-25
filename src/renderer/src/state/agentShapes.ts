import { insertLines, type Line } from '../../../shared/document'
import { centred, colorOf, edgeOf, isShape, readShape, redrawShape, resizeShape, type ShapeKind, shapesOf, withAngle, withColor, withEdge } from '../../../shared/shapes'
import { baseOf, editTags, shiftSign, withPath } from '../../../shared/signs'
import { num } from '../../../shared/tags'
import { groupById, shapeById } from './agentRows'
import { editInBackground, editLines, editor } from './editor'
import { backgroundOf, hasText, shapeLine, styleName } from './shapes'

const MAX_LISTED = 30
/** A part of the shorter side, for a rounded shape without a given radius. */
const DEFAULT_RADIUS = 0.2

interface Look { color?: string; opacity?: number; border?: number; borderColor?: string; blur?: number }
interface NewShape extends Look { kind: ShapeKind; start: number; end: number; x: number; y: number; width: number; height: number; radius?: number; angle: number; layer: number }
interface ShapeEdit extends Look { id: number; kind?: ShapeKind; x?: number; y?: number; width?: number; height?: number; radius?: number; angle?: number }

function withShapeLook(l: Line, { color, opacity, border, borderColor, blur }: Look): Line {
  let next = l
  if (color !== undefined || opacity !== undefined) next = withColor(next, 'fill', { color, opacity })
  if (borderColor !== undefined) next = withColor(next, 'border', { color: borderColor })
  if (border !== undefined) next = withEdge(next, 'bord', border)
  return blur === undefined ? next : withEdge(next, 'blur', blur)
}

/** The angles that the animations of the line reach. */
const turnTargets = (l: Line, by: number): Line => editTags(l, (tags) => tags.map((t) => t.name !== 't' ? t : {
  ...t, value: t.value.replace(/(\\frz?)(-?(?:\d+(?:\.\d+)?|\.\d+))/g, (_, name, angle) => name + num(Number(angle) + by))
}))

/** Empty for a row with text. */
export function describeShapes(lines: Line[], head: string): string[] {
  if (!isShape(lines[0])) return []
  const shapes = shapesOf(lines, head, true)
  const list = shapes.slice(0, MAX_LISTED).map((parts) => {
    const [l] = parts
    const shape = readShape(l, head)
    const { color, opacity } = colorOf(l, head, 'fill')
    const border = edgeOf(l, head, 'bord')
    const outline = colorOf(l, head, 'border')
    return [
      `Shape id ${l.id}`, parts.length > 1 && `lines ${parts.length}`,
      shape ? `${shape.kind ?? 'free form'}, centre ${num(shape.center.x)},${num(shape.center.y)}, size ${num(shape.width)}x${num(shape.height)}, angle ${num(shape.angle)}` : 'complex drawing',
      shape?.kind === 'round' && `radius ${num(shape.radius)}`, `color ${color}, opacity ${Math.round(opacity * 100) / 100}`,
      `border ${num(border)}${border ? ` ${outline.color}, opacity ${Math.round(outline.opacity * 100) / 100}` : ''}`, `blur ${num(edgeOf(l, head, 'blur'))}`
    ].filter(Boolean).join(' | ')
  })
  return shapes.length > MAX_LISTED ? [...list, `And ${shapes.length - MAX_LISTED} more shapes`] : list
}

function insert(added: Line[]): string {
  // From the last one: a line goes before the lines with the same start.
  editInBackground((doc) => ({ ...doc, lines: added.reduceRight((lines, l) => insertLines(lines, [l]), doc.lines) }))
  const { head } = editor.get().doc
  return added.flatMap((l) => describeShapes([l], head)).join('\n')
}

export function addShapes({ items }: { items: NewShape[] }): string {
  const { head } = editor.get().doc
  return insert(items.map(({ kind, start, end, x, y, width, height, radius = Math.min(width, height) * DEFAULT_RADIUS, angle, layer, ...look }) => {
    const line = withPath(shapeLine({ start, end, layer: String(layer), style: styleName(), status: 'ai' }, kind, width, height, radius), { from: { x, y }, to: null, times: [] })
    const turned = angle || baseOf(line, head).angle ? withAngle(line, angle) : line
    // The outline of the style can be transparent.
    const outlined = look.borderColor === undefined ? turned : withColor(turned, 'border', { opacity: 1 })
    return withShapeLook(outlined, { ...look, color: look.color ?? '#FFFFFF', opacity: look.opacity ?? 1 })
  }))
}

function editShape(parts: Line[], head: string, { id, kind, x, y, width, height, radius, angle, ...look }: ShapeEdit): Line[] {
  const paint = (list: Line[]): Line[] => list.map((l) => withShapeLook(l, look))
  if ([kind, x, y, width, height, radius, angle].every((v) => v === undefined)) return paint(parts)
  const ready = parts.map((l) => centred(l, head)).filter((l) => l !== null)
  const shape = ready.length === parts.length ? readShape(ready[0], head) : null
  if (!shape) throw new Error(`id ${id}: this drawing is too complex, only its colours, border and blur can change`)
  const nextKind = kind ?? shape.kind
  if (radius !== undefined && nextKind !== 'round') throw new Error(`id ${id}: only the kind "round" has a radius`)
  // A shape that grows from nothing has a start scale of 0: the size is for the full one.
  const { scaleX, scaleY } = baseOf(ready[0], head)
  const unit = { x: (scaleX || 100) / 100, y: (scaleY || 100) / 100 }
  const old = { width: shape.drawn.width * unit.x, height: shape.drawn.height * unit.y }
  if ((width !== undefined && !old.width) || (height !== undefined && !old.height)) throw new Error(`id ${id}: a line without width or height cannot be resized`)
  // By a ratio: each part and frame has its own scale.
  const ratio = { x: width === undefined ? 1 : width / old.width, y: height === undefined ? 1 : height / old.height }
  const corner = radius ?? (shape.kind === 'round' ? shape.drawn.radius * unit.x : Math.min(width ?? old.width, height ?? old.height) * DEFAULT_RADIUS)
  const by = { x: (x ?? shape.center.x) - shape.center.x, y: (y ?? shape.center.y) - shape.center.y }
  return paint(ready.map((l) => {
    let next = ratio.x === 1 && ratio.y === 1 ? l : resizeShape(l, head, ratio)
    if (nextKind && (kind !== undefined || radius !== undefined)) next = redrawShape(next, nextKind, corner / unit.x)
    if (by.x || by.y) next = shiftSign(next, head, by)
    if (angle === undefined) return next
    const turned = angle - shape.angle
    return turnTargets(withAngle(next, baseOf(l, head).angle + turned), turned)
  }))
}

export function editShapes({ items }: { items: ShapeEdit[] }): string {
  const { head } = editor.get().doc
  const changed = new Map<number, Line>()
  const edited: number[] = []
  for (const item of items) {
    const { lines } = groupById(item.id)
    if (!isShape(lines[0])) throw new Error(`id ${item.id}: this is not a drawing`)
    // By the lines before any change: they decide which parts belong together.
    const parts = shapeById(item.id)
    editShape(parts.map((l) => changed.get(l.id) ?? l), head, item).forEach((l) => changed.set(l.id, l))
    edited.push(parts[0].id)
  }
  editLines(changed.values(), (l) => changed.get(l.id)!)
  return [...new Set(edited)].flatMap((id) => describeShapes([changed.get(id)!], head)).join('\n')
}

export function addBackgroundTo({ id }: { id: number }): string {
  const line = groupById(id).lines.find((l) => l.id === id)!
  if (!hasText(line)) throw new Error(`id ${id}: this line has no text`)
  const { shapes, add } = backgroundOf(line)
  editInBackground(add)
  return describeShapes(shapes, editor.get().doc.head).join('\n')
}
