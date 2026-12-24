import { type Line, newId } from './document'
import { baseOf, defaultPoint, lookOf, pathOf, type Point, pointAt, styleOf, tagsOf, withPrefix } from './signs'
import { num, numbers, readTags, type Tag, writeTags } from './tags'

interface Look extends Point { scaleX: number; scaleY: number; angle: number }
/** The look of a sign at one moment. Between two points everything changes evenly. */
export interface Key extends Look {
  time: number
  /** The id of the line that the part after this point comes from. */
  line: number
  /** The look at the end of the part before this point, when the sign jumps here. */
  before?: Look
  /** The part before this jump is still in every layer. */
  isStillBefore?: boolean
}

/** Points cannot be closer than this. Shorter lines are frames of a sign. */
export const MIN_PART_MS = 100
/** A motion that nearly fills its line counts as a motion of the whole line. */
const EDGE_MS = 50
const TOUCH_MS = 15
/** These come from the points, other tags stay as they are. */
const FROM_KEYS = ['pos', 'move', 'fscx', 'fscy', 'frz', 'fr', 'fad']

/**
 * One line for each part between two points, one row for each layer.
 * null = frames or lines with other timing, which have no points to edit.
 */
export function layersOf(lines: Line[]): Line[][] | null {
  const parts = new Map<string, Line[]>()
  for (const l of [...lines].sort((a, b) => a.start - b.start)) {
    const key = `${l.start}-${l.end}`
    parts.set(key, [...(parts.get(key) ?? []), l])
  }
  const rows = [...parts.values()]
  if (!rows.length) return null
  const isJoined = rows.every((r, i) => r.length === rows[0].length && (!i || Math.abs(r[0].start - rows[i - 1][0].end) <= TOUCH_MS))
  const isLong = rows.length === 1 || (rows.at(-1)![0].end - rows[0][0].start) / rows.length >= MIN_PART_MS
  if (!isJoined || !isLong || lines.some((l) => tagsOf(l).some((t) => t.name === 'fade'))) return null
  return rows[0].map((_, layer) => rows.map((r) => r[layer]))
}

interface Animation { times: number[]; accel: number; tags: Tag[] }

/** \t(tags), \t(accel,tags), \t(from,to,tags) or \t(from,to,accel,tags) */
function readAnimation({ value }: Tag, length: number): Animation {
  const at = value.indexOf('\\')
  const given = numbers(value.slice(0, Math.max(0, at)))
  return {
    times: given.length >= 2 ? given.slice(0, 2) : [0, length],
    accel: given.length % 2 ? given.at(-1)! : 1,
    tags: at < 0 ? [] : readTags(value.slice(at, -1))
  }
}

interface Motion { line: Line; from: Look; to: Look; inner: number[]; at: (time: number) => Key; rest: Tag[]; animations: Animation[] }

function readMotion(line: Line, head: string): Motion {
  const length = line.end - line.start
  const isWhole = ([from, to]: number[]): boolean => from <= EDGE_MS && to >= length - EDGE_MS
  const path = pathOf(line, head)
  if (path.times.length === 2 && (isWhole(path.times) || path.times[1] <= path.times[0])) path.times = []
  const { scaleX, scaleY, angle } = baseOf(line, head)
  const from = { ...path.from, scaleX, scaleY, angle }
  const to = { ...(path.to ?? path.from), scaleX, scaleY, angle }
  const tags = tagsOf(line)
  const animations: Animation[] = []
  for (const animation of tags.filter((t) => t.name === 't').map((t) => readAnimation(t, length))) {
    const kept = animation.tags.filter((t) => {
      const [value] = numbers(t.value)
      if (value === undefined || animation.accel !== 1 || !isWhole(animation.times)) return true
      if (t.name === 'fscx') to.scaleX = value
      else if (t.name === 'fscy') to.scaleY = value
      else if (t.name === 'frz' || t.name === 'fr') to.angle = value
      else return true
      return false
    })
    if (kept.length) animations.push({ ...animation, tags: kept })
  }
  const at = (time: number): Key => {
    const part = Math.min(1, Math.max(0, (time - line.start) / (length || 1)))
    const between = (a: number, b: number): number => a + (b - a) * part
    return {
      time, line: line.id, ...pointAt(path, line, time),
      scaleX: between(from.scaleX, to.scaleX), scaleY: between(from.scaleY, to.scaleY), angle: between(from.angle, to.angle)
    }
  }
  const inner = path.to ? path.times.filter((t) => t > EDGE_MS && t < length - EDGE_MS).map((t) => line.start + t) : []
  return { line, from, to, inner, at, rest: tags.filter((t) => t.name !== 't' && !FROM_KEYS.includes(t.name)), animations }
}

export function readKeys(layer: Line[], head: string): Key[] {
  const motions = layer.map((l) => readMotion(l, head))
  const last = motions.at(-1)!
  const first = (m: Motion, i: number): Key => {
    const key = m.at(m.line.start)
    if (!i) return key
    const { time: _, line: __, ...before } = motions[i - 1].at(motions[i - 1].line.end)
    return isSameLook(before, key) ? key : { ...key, before }
  }
  return [...motions.flatMap((m, i) => [first(m, i), ...m.inner.map(m.at)]), last.at(last.line.end)]
}

/** A layer also gets the points of the others: a number means the same point in all. */
export function readLayers(layers: Line[][], head: string): Key[][] {
  const own = layers.map((layer) => readKeys(layer, head))
  const times = [...new Set(own.flat().map((k) => k.time))].sort((a, b) => a - b)
  // A line without length has both its points at one time.
  if (times.length < 2) return own
  /** Points of different layers at almost one time are one point. Points of one layer stay apart. */
  const points: number[][] = []
  for (const time of times) {
    const last = points.at(-1)
    const isSame = last && time - last[0] < MIN_PART_MS &&
      !own.some((keys) => keys.some((k) => k.time === time) && keys.some((k) => last.includes(k.time)))
    if (isSame) last.push(time)
    else points.push([time])
  }
  const all = own.map((keys) => points.map((near) => {
    const key = keys.find((k) => near.includes(k.time))
    return key ? { ...key, time: near[0] } : exactLook(keys, near[0])
  }))
  // A jump of one layer is a jump in all of them: an edit beside it changes the same part.
  return all.map((keys) => keys.map((key, i) => !all.some((k) => k[i].before) ? key : {
    ...key, before: key.before ?? key, isStillBefore: all.every((k) => isSameLook(k[i - 1], k[i].before ?? k[i]))
  }))
}

const isSameLook = (a: Look, b: Look): boolean =>
  (['x', 'y', 'scaleX', 'scaleY', 'angle'] as const).every((k) => Math.abs(a[k] - b[k]) < 0.001)
export const isAnimated = (keys: Key[]): boolean => keys.length > 2 || !isSameLook(keys[0], keys[1])

function writeKeys(layer: Line[], keys: Key[], head: string): Line[] {
  const motions = layer.map((l) => readMotion(l, head))
  const { fadeIn } = lookOf(layer[0], head)
  const { fadeOut } = lookOf(layer.at(-1)!, head)
  const place = defaultPoint(layer[0], head)
  const isPlaced = layer.some((l) => tagsOf(l).some((t) => t.name === 'pos' || t.name === 'move')) ||
    keys.some((k) => k.x !== place.x || k.y !== place.y)
  return keys.slice(1).map((b, i) => {
    const a = keys[i]
    const end = b.before ?? b
    const { line, rest, animations } = motions.find((m) => m.line.id === a.line) ?? motions[0]
    const style = styleOf(line, head)
    const looks = [['fscx', a.scaleX, end.scaleX, style.scaleX], ['fscy', a.scaleY, end.scaleY, style.scaleY], ['frz', a.angle, end.angle, style.angle]] as const
    const tags = [...rest]
    const isMoving = a.x !== end.x || a.y !== end.y
    if (isMoving) tags.push({ name: 'move', value: `(${[a.x, a.y, end.x, end.y].map(num).join(',')})` })
    else if (isPlaced) tags.push({ name: 'pos', value: `(${num(a.x)},${num(a.y)})` })
    for (const [name, from, , standard] of looks) if (from !== standard) tags.push({ name, value: num(from) })
    const fade = [i === 0 ? fadeIn : 0, i === keys.length - 2 ? fadeOut : 0]
    if (fade.some(Boolean)) tags.push({ name: 'fad', value: `(${fade.map(num).join(',')})` })
    const changes = looks.filter(([, from, to]) => from !== to).map(([name, , to]) => ({ name, value: num(to) }))
    if (changes.length) tags.push({ name: 't', value: `(${writeTags(changes).slice(1, -1)})` })
    for (const { times, accel, tags: inner } of animations) {
      const [from, to] = times.map((t) => Math.round(t + line.start - a.time))
      // libass reads an end of 0 as "the whole line".
      tags.push({ name: 't', value: `(${from},${to || -1},${accel === 1 ? '' : `${num(accel)},`}${writeTags(inner).slice(1, -1)})` })
    }
    return withPrefix({ ...line, id: layer[i]?.id ?? newId(), start: a.time, end: b.time }, writeTags(tags))
  })
}

export function changeKeys(layers: Line[][], head: string, change: (keys: Key[]) => Key[]): Line[] {
  const keys = readLayers(layers, head)
  return layers.flatMap((layer, i) => writeKeys(layer, change(keys[i]), head)).sort((a, b) => a.start - b.start)
}

/** -1 between points. */
export function keyAt(keys: Key[], time: number): number {
  const away = keys.map((k) => Math.abs(k.time - time))
  const nearest = Math.min(...away)
  return nearest < MIN_PART_MS ? away.indexOf(nearest) : -1
}

/** A jump has two looks: takes the one on the side of this time. */
export const sideOf = (key: Key, time: number): Key => (key.before && time < key.time ? { ...key, ...key.before } : key)

/** Adds the point first when there is none at this time. */
export function withKey(keys: Key[], time: number, change: (k: Key) => Key): Key[] {
  const at = keyAt(keys, time)
  if (at >= 0) {
    // The end of a part before a jump has no point of its own, so a still part changes at both ends.
    const isEnd = !!keys[at].before && time < keys[at].time
    const start = !isEnd ? at : keys[at].isStillBefore ? at - 1 : -1
    const end = isEnd ? at : keys[at + 1]?.isStillBefore ? at + 1 : -1
    return keys.map((k, i) => (i === start ? change(k) : i === end ? { ...k, before: change({ ...k, ...k.before }) } : k))
  }
  const next = keys.findIndex((k) => k.time > time)
  if (next < 1) return keys
  return [...keys.slice(0, next), change(lookAt(keys, time)), ...keys.slice(next)]
}

function exactLook(keys: Key[], time: number): Key {
  const next = keys.findIndex((k) => k.time > time)
  if (next < 1) return next ? keys.at(-1)! : keys[0]
  const [a, b] = [keys[next - 1], keys[next].before ?? keys[next]]
  const part = (time - a.time) / (keys[next].time - a.time)
  const between = (from: number, to: number): number => from + (to - from) * part
  return {
    time, line: a.line, x: between(a.x, b.x), y: between(a.y, b.y),
    scaleX: between(a.scaleX, b.scaleX), scaleY: between(a.scaleY, b.scaleY), angle: between(a.angle, b.angle)
  }
}

export function lookAt(keys: Key[], time: number): Key {
  const look = exactLook(keys, time)
  // .ass times have a step of 10 ms.
  return keys.includes(look) ? look : { ...look, time: Math.round(time / 10) * 10, x: Math.round(look.x), y: Math.round(look.y) }
}

/** Not past its neighbours. */
export const retimeKey = (keys: Key[], at: number, time: number): Key[] => keys.map((k, i) => (i !== at ? k : {
  ...k, time: Math.min((keys[at + 1]?.time ?? Infinity) - MIN_PART_MS, Math.max((keys[at - 1]?.time ?? -MIN_PART_MS) + MIN_PART_MS, time))
}))
