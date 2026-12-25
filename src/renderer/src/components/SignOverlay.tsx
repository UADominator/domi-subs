import { useEffect, useRef, useState } from 'react'
import type { Line } from '../../../shared/document'
import { changeKeys, isAnimated, type Key, layersOf, readLayers, withKey } from '../../../shared/motion'
import { defaultPoint, pathOf, type Point, pointAt, shiftSign, type Snap, snapPoint } from '../../../shared/signs'
import { getStyles, playRes } from '../../../shared/styles'
import { centred, isShape, shapesOf } from '../../../shared/shapes'
import { visible } from '../../../shared/tags'
import { editor, groupOf, groups, replaceSign, select, setSelection } from '../state/editor'
import { player } from '../state/player'
import { preview } from '../state/preview'
import { settings } from '../state/settings'
import { useVideoTime } from '../state/videoTime'
import { type Grip, gripPoint, type PlacedShape, reshaped, shapeAt, ShapeFrame } from './ShapeFrame'

interface Handle {
  id: string
  lines: Line[]
  /** The line of the group that is on screen. */
  line: Line
  at: Point
  /** The number of an animation point. null = the sign where it is now. */
  point: number | null
  /** What a drag changes at this time. null = the whole sign moves. */
  time: number | null
}
interface Reshape { shape: PlacedShape; grip: Grip; from: Point; next: Line[] | null }
interface Drag { handle: Handle | null; from: Point; to: Point; snap: Snap | null }

const RADIUS = 18
const MIN_DRAG = 4

const keysOf = (lines: Line[], head: string): Key[] | null => {
  const layers = layersOf(lines)
  const keys = layers && readLayers(layers, head)[0]
  return keys && isAnimated(keys) ? keys : null
}

/** The points of the selected animation, and one point for every sign on screen. */
function handlesOf(lines: Line[], time: number, isActive: boolean, head: string): Handle[] {
  const line = lines.find((l) => l.start <= time && time < l.end)
  if (!line || line.comment) return []
  if (!/\\(pos|move)\(/.test(line.text || line.orig || '') && !isActive) return []
  const base = { lines, line }
  const isDrawn = isShape(line)
  const keys = isActive ? keysOf(isDrawn ? lines.map((l) => centred(l, head) ?? l) : lines, head) : null
  const points = (keys ?? []).map((k, i) => ({ ...base, id: `${lines[0].id}-${i}`, at: k, point: i, time: k.time }))
  // A shape has its own frame.
  if (isDrawn) return points
  return [
    ...points,
    { ...base, id: String(lines[0].id), at: pointAt(pathOf(line, head), line, time), point: null, time: keys && time }
  ]
}

/** The arrays of the lines are new on each render, and the line on screen changes with the time. */
const isOneSign = (a: Handle, b: Handle): boolean => a.lines.some((l) => l.id === b.line.id)

/** Screen edges with margins, centres, the old place of the sign, and other signs. */
function guidesFor(handle: Handle, handles: Handle[], head: string): { x: number[]; y: number[] } {
  const { width, height } = playRes(head)
  const style = getStyles(head).find((s) => s.name === handle.line.style) ?? {}
  const [left, right, vertical] = ['marginl', 'marginr', 'marginv'].map((f) => Number(style[f]) || 0)
  const others = handles.filter((h) => !isOneSign(h, handle)).map((h) => h.at)
  const points = [handle.at, defaultPoint(handle.line, head), ...others]
  return {
    x: [left, width / 2, width - right, ...points.map((p) => p.x)],
    y: [vertical, height / 2, height - vertical, ...points.map((p) => p.y)]
  }
}

function moved({ lines, time }: Handle, by: Point, head: string): Line[] {
  const layers = time === null ? null : layersOf(lines)
  if (!layers) return lines.map((l) => shiftSign(l, head, by))
  return changeKeys(layers, head, (keys) => withKey(keys, time!, (k) => ({ ...k, x: k.x + by.x, y: k.y + by.y })))
}

/** Claude can change the lines during a drag. */
function refreshed(handle: Handle, all: Line[]): Handle {
  const byId = new Map(all.map((l) => [l.id, l]))
  if (handle.lines.every((l) => byId.get(l.id) === l)) return handle
  const lines = handle.lines.flatMap((l) => byId.get(l.id) ?? [])
  return { ...handle, lines, line: byId.get(handle.line.id) ?? handle.line }
}

/** null = no video. */
function useAspect(): number | null {
  const [aspect, setAspect] = useState<number | null>(null)
  useEffect(() => {
    const el = player.el
    const update = (): void => setAspect(el?.videoWidth ? el.videoWidth / el.videoHeight : null)
    update()
    el?.addEventListener('resize', update)
    return () => el?.removeEventListener('resize', update)
  }, [])
  return aspect
}

/** At its end the line is already gone: the last point shows the frame before. */
function goToPoint({ lines, time }: Handle): void {
  const isLast = time! >= Math.max(...lines.map((l) => l.end))
  if (isLast) player.seek(time! - 1500 / player.fps)
  else player.seekInto(time!)
}

/** A drag moves a sign, or one point of its animation. The current place of an animated sign becomes a new point. */
export function SignOverlay() {
  const { doc, active, selected } = editor.use()
  const time = useVideoTime()
  const svg = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [reshape, setReshape] = useState<Reshape | null>(null)
  const { width, height } = playRes(doc.head)
  // libass stretches the subtitle frame to the picture: x grows by this much on the screen.
  const stretch = ((useAspect() ?? width / height) * height) / width
  const activeLines = active === null ? undefined : groupOf(active)?.lines
  const isActive = (lines: Line[]): boolean => lines.some((l) => l.id === active)
  /** A small shape stays reachable over a large one, and the selected one over all. */
  const shapes = groups().flatMap(({ lines }) => (isShape(lines[0]) ? shapesOf(lines, doc.head) : [])).flatMap((lines) => {
    const found = shapeAt(lines, time, doc.head)
    return found ? [found] : []
  }).sort((a, b) => Number(isActive(a.lines)) - Number(isActive(b.lines)) || b.width * b.height - a.width * a.height)
  const handles = groups().flatMap(({ lines }) => (isShape(lines[0])
    ? shapesOf(lines, doc.head).flatMap((shape) => handlesOf(shape, time, isActive(shape), doc.head))
    : handlesOf(lines, time, lines === activeLines, doc.head)))
  useEffect(() => () => preview.set({ doc: null }), [])

  const pointOf = (e: React.PointerEvent): Point => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse())
    return { x: p.x / stretch, y: p.y }
  }
  const startReshape = (e: React.PointerEvent, shape: PlacedShape, grip: Grip): void => {
    e.stopPropagation()
    if (e.button !== 0) return
    svg.current!.setPointerCapture(e.pointerId)
    player.el?.pause()
    setReshape({ shape, grip, from: pointOf(e), next: null })
  }
  /** The grip moves as far as the pointer. null = too close for a drag. */
  const reshapedBy = (e: React.PointerEvent, { shape, grip, from }: Reshape): Line[] | null => {
    const [to, held] = [pointOf(e), gripPoint(shape, grip)]
    if (Math.hypot(to.x - from.x, to.y - from.y) < MIN_DRAG) return null
    return reshaped(shape, grip, { x: held.x + to.x - from.x, y: held.y + to.y - from.y }, time, doc.head, e.shiftKey)
  }
  const show = (old: Line[], next: Line[]): void => {
    // Only the lines on screen: a long episode must not slow the drag down.
    const isNow = (l: Line): boolean => l.start <= time && time < l.end
    const byId = new Map(next.map((l) => [l.id, l]))
    const kept = doc.lines.filter((l) => isNow(l) && !old.some((o) => o.id === l.id && !byId.has(l.id))).map((l) => byId.get(l.id) ?? l)
    const known = new Set(doc.lines.map((l) => l.id))
    preview.set({ doc: { ...doc, lines: [...kept, ...next.filter((l) => !known.has(l.id))].filter(isNow) } })
  }
  /** The sign point sticks to the guides, not the pointer. */
  const update = (e: React.PointerEvent, { handle: grabbed, from }: Drag): Drag => {
    const to = pointOf(e)
    if (!grabbed) return { handle: grabbed, from, to, snap: null }
    const handle = refreshed(grabbed, doc.lines)
    const free = { x: handle.at.x + to.x - from.x, y: handle.at.y + to.y - from.y }
    const snap = snapPoint(free, guidesFor(handle, handles, doc.head), e.altKey ? -1 : settings().signs.snapDistance)
    return { handle, from, to: { x: from.x + snap.point.x - handle.at.x, y: from.y + snap.point.y - handle.at.y }, snap }
  }
  const shift = ({ from, to }: Drag): Point => ({ x: to.x - from.x, y: to.y - from.y })
  const isRealDrag = (d: Drag): boolean => Math.hypot(shift(d).x, shift(d).y) >= MIN_DRAG

  const start = (e: React.PointerEvent, handle: Handle | null): void => {
    e.stopPropagation()
    if (e.button !== 0) return
    svg.current!.setPointerCapture(e.pointerId)
    player.el?.pause()
    if (handle) {
      const isSelected = handle.lines.every((l) => selected.has(l.id))
      // A row of the table selects all shapes of its group, and a click picks one of them.
      if (!isSelected || (isShape(handle.line) && selected.size > handle.lines.length)) select(handle.lines)
      else if (!isActive(handle.lines)) setSelection(selected, handle.line.id)
    }
    const p = pointOf(e)
    setDrag({ handle: handle && e.shiftKey ? { ...handle, time: null } : handle, from: p, to: p, snap: null })
  }
  const move = (e: React.PointerEvent): void => {
    if (reshape) {
      const next = reshapedBy(e, reshape)
      setReshape({ ...reshape, next })
      show(reshape.shape.lines, next ?? reshape.shape.lines)
      return
    }
    if (!drag) return
    const next = update(e, drag)
    setDrag(next)
    if (!next.handle?.lines.length || !isRealDrag(next)) return
    show(next.handle.lines, moved(next.handle, shift(next), doc.head))
  }
  const finish = (e: React.PointerEvent): void => {
    if (reshape) {
      const { shape } = reshape
      const next = reshapedBy(e, reshape)
      setReshape(null)
      preview.set({ doc: null })
      // The agent can change or delete the lines during a drag.
      const isSame = shape.lines.every((l) => doc.lines.includes(l))
      if (next && isSame) replaceSign(shape.lines, next)
      return
    }
    if (!drag) return
    // The last move may not be rendered yet: the end comes from the event.
    const last = update(e, drag)
    const { handle, from, to } = last
    setDrag(null)
    preview.set({ doc: null })
    if (handle) {
      if (!handle.lines.length) return
      if (isRealDrag(last)) replaceSign(handle.lines, moved(handle, shift(last), doc.head))
      else if (handle.point !== null) goToPoint(handle)
      return
    }
    if (!isRealDrag(last)) return
    const isInside = (v: number, a: number, b: number): boolean => v >= Math.min(a, b) && v <= Math.max(a, b)
    const found = handles.filter((h) => h.point === null && isInside(h.at.x, from.x, to.x) && isInside(h.at.y, from.y, to.y))
    if (found.length) select(found.flatMap((h) => h.lines))
  }
  const cancel = (): void => { setDrag(null); setReshape(null); preview.set({ doc: null }) }

  /** During a drag: the whole path as it will be. */
  const shown = !drag?.handle ? handles : handles.filter((h) => !isOneSign(h, drag.handle!))
    .concat(handlesOf(moved(drag.handle, shift(drag), doc.head), time, true, doc.head))
  const dragged = drag?.handle ? { x: drag.handle.at.x + shift(drag).x, y: drag.handle.at.y + shift(drag).y } : { x: 0, y: 0 }
  const path = shown.filter((h) => h.point !== null).map((h) => `${h.at.x * stretch},${h.at.y}`).join(' ')
  const shownShapes = shapes.map((s) => {
    const next = reshape?.shape.line.id === s.line.id ? reshape.next
      : drag?.handle && drag.handle.line.id === s.line.id && drag.handle.point === null ? moved(drag.handle, shift(drag), doc.head) : null
    return (next && shapeAt(next, time, doc.head)) ?? s
  })
  // By the old line: a new point gives the part on screen a new id.
  const changing = reshape?.next ? shownShapes[shapes.findIndex((s) => s.line.id === reshape.shape.line.id)] : undefined
  const { guideX = null, guideY = null } = drag?.snap ?? {}
  return (
    <svg ref={svg} className="signs" viewBox={`0 0 ${width * stretch} ${height}`}
      onPointerDown={(e) => start(e, null)} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel}>
      {guideX !== null && <line className="guide" x1={guideX * stretch} x2={guideX * stretch} y1={0} y2={height} />}
      {guideY !== null && <line className="guide" x1={0} x2={width * stretch} y1={guideY} y2={guideY} />}
      {drag && !drag.handle && <rect className="frame" x={Math.min(drag.from.x, drag.to.x) * stretch} y={Math.min(drag.from.y, drag.to.y)}
        width={Math.abs(drag.to.x - drag.from.x) * stretch} height={Math.abs(drag.to.y - drag.from.y)} />}
      {shownShapes.map((s, i) => (
        <ShapeFrame key={shapes[i].line.id} shape={s} stretch={stretch} isActive={isActive(shapes[i].lines)}
          onMove={(e) => start(e, { id: String(s.line.id), lines: shapes[i].lines, line: shapes[i].line, at: shapes[i].center, point: null, time: shapes[i].isAnimated ? time : null })}
          onGrip={(e, grip) => startReshape(e, shapes[i], grip)} />
      ))}
      {path && <polyline points={path} />}
      {shown.map((h) => (
        <g key={h.id}>
          <circle className={`${h.point === null ? '' : 'key'} ${h.lines.some((l) => selected.has(l.id)) ? 'on' : ''}`} cx={h.at.x * stretch} cy={h.at.y} r={RADIUS}
            data-tip={h.point === null ? visible(h.line.text || h.line.orig || '') : 'Точка анімації'} onPointerDown={(e) => start(e, h)} />
          {h.point !== null && <text className="number" x={h.at.x * stretch} y={h.at.y}>{h.point + 1}</text>}
        </g>
      ))}
      {drag?.handle && isRealDrag(drag) && <text x={dragged.x * stretch + RADIUS * 1.5} y={dragged.y + RADIUS * 2.5}>{Math.round(dragged.x)}, {Math.round(dragged.y)}</text>}
      {changing && <text x={changing.center.x * stretch} y={changing.center.y} textAnchor="middle">
        {reshape!.grip ? `${Math.round(changing.width)} × ${Math.round(changing.height)}` : `${Math.round(changing.angle * 10) / 10}°`}
      </text>}
    </svg>
  )
}
