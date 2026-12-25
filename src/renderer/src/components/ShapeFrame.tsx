import type { Line } from '../../../shared/document'
import { animatedLook, changeKeys, isAnimated, layersOf, lookAt, readKeys, readLayers, withKey } from '../../../shared/motion'
import { centred, MIN_SIZE, readShape, resizeShape, turn, withAngle } from '../../../shared/shapes'
import { baseOf, type Point } from '../../../shared/signs'

export interface PlacedShape {
  lines: Line[]
  /** The one on screen. */
  line: Line
  center: Point
  width: number
  height: number
  angle: number
  isAnimated: boolean
  /** null = its form cannot change. */
  ready: Line[] | null
}

/** Which side is held: -1, 0 or 1 on each axis. null = the shape turns. */
export type Grip = { x: number; y: number } | null

const GRIPS = [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x) => ({ x, y }))).filter((g) => g.x || g.y)
const GRIP_SIZE = 16
const TURN_DISTANCE = 46
const ANGLE_STEP = 15
/** Closer than this, the shape turns straight. */
const STRAIGHT = 2

export function shapeAt(lines: Line[], time: number, head: string): PlacedShape | null {
  const at = lines.findIndex((l) => !l.comment && l.start <= time && time < l.end)
  if (at < 0) return null
  const line = lines[at]
  const all = lines.map((l) => centred(l, head))
  const ready = all.every((l) => l !== null) ? all : null
  const own = ready?.[at] ?? line
  const shape = readShape(own, head)
  if (!shape) return null
  const layers = ready && layersOf(ready)
  const keys = layers && readLayers(layers, head)[Math.max(0, layers.findIndex((layer) => layer.some((l) => l.id === line.id)))]
  const { scaleX, scaleY } = animatedLook(own, lookAt(readKeys([own], head), time), head)
  const base = {
    lines, line, ready, isAnimated: !!keys && isAnimated(keys), width: (shape.drawn.width * scaleX) / 100, height: (shape.drawn.height * scaleY) / 100
  }
  if (!keys || !base.isAnimated) return { ...base, center: shape.center, angle: shape.angle }
  const look = lookAt(keys, time)
  return { ...base, center: { x: look.x, y: look.y }, angle: look.angle }
}

/** x and y are parts of its half size. */
const pointIn = ({ center, width, height, angle }: PlacedShape, x: number, y: number, away = 0): Point => {
  const p = turn({ x: (x * width) / 2, y: (y * height) / 2 - away }, angle)
  return { x: center.x + p.x, y: center.y + p.y }
}

export const gripPoint = (shape: PlacedShape, grip: Grip): Point => (grip ? pointIn(shape, grip.x, grip.y) : pointIn(shape, 0, -1, TURN_DISTANCE))

/** "isFixed" keeps the proportions, or turns by steps. */
export function reshaped(shape: PlacedShape, grip: Grip, to: Point, time: number, head: string, isFixed: boolean): Line[] {
  const { center, width, height, angle, ready } = shape
  if (!ready) return shape.lines
  const from = { x: to.x - center.x, y: to.y - center.y }
  if (!grip) {
    const free = (Math.atan2(-from.x, -from.y) * 180) / Math.PI
    const near = Math.round(free / 90) * 90
    const next = isFixed ? Math.round(free / ANGLE_STEP) * ANGLE_STEP : Math.abs(free - near) < STRAIGHT ? near : Math.round(free * 10) / 10
    const layers = layersOf(ready)
    // The nearest full turn: an animation must not spin the other way.
    const close = next + Math.round((angle - next) / 360) * 360
    if (!layers || !shape.isAnimated) return ready.map((l) => withAngle(l, baseOf(l, head).angle + close - angle))
    return changeKeys(layers, head, (keys) => withKey(keys, time, (k) => ({ ...k, angle: close })))
  }
  const local = turn(from, -angle)
  let scaleX = grip.x && width ? Math.max(MIN_SIZE, local.x * grip.x + width / 2) / width : 1
  let scaleY = grip.y && height ? Math.max(MIN_SIZE, local.y * grip.y + height / 2) / height : 1
  if (isFixed) {
    const least = Math.min(1, MIN_SIZE / Math.min(width, height))
    scaleX = scaleY = Math.max(least, grip.x && grip.y ? Math.max(scaleX, scaleY) : grip.x ? scaleX : scaleY)
  }
  // The opposite side stays.
  const by = turn({ x: (grip.x * width * (scaleX - 1)) / 2, y: (grip.y * height * (scaleY - 1)) / 2 }, angle)
  return ready.map((l) => resizeShape(l, head, { x: scaleX, y: scaleY }, by))
}

export function ShapeFrame({ shape, stretch, isActive, onMove, onGrip }: {
  shape: PlacedShape; stretch: number; isActive: boolean; onMove: (e: React.PointerEvent) => void; onGrip: (e: React.PointerEvent, grip: Grip) => void
}) {
  const at = (p: Point): string => `${p.x * stretch},${p.y}`
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => at(pointIn(shape, x, y))).join(' ')
  const top = pointIn(shape, 0, -1)
  const handle = gripPoint(shape, null)
  return (
    <g className={`shape ${isActive ? 'on' : ''}`}>
      <polygon points={corners} data-tip={isActive ? undefined : 'Фігура'} onPointerDown={onMove} />
      {isActive && shape.ready && <>
        <line x1={top.x * stretch} y1={top.y} x2={handle.x * stretch} y2={handle.y} />
        <circle cx={handle.x * stretch} cy={handle.y} r={GRIP_SIZE * 0.7} data-tip="Обернути" onPointerDown={(e) => onGrip(e, null)} />
        {GRIPS.map((g) => {
          const p = pointIn(shape, g.x, g.y)
          return <rect key={`${g.x},${g.y}`} x={p.x * stretch - GRIP_SIZE / 2} y={p.y - GRIP_SIZE / 2} width={GRIP_SIZE} height={GRIP_SIZE}
            transform={`rotate(${-shape.angle} ${p.x * stretch} ${p.y})`} onPointerDown={(e) => onGrip(e, g)} />
        })}
      </>}
    </g>
  )
}
