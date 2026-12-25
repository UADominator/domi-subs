import { type Line, newId, shownText } from './document'
import type { Settings } from './settings'
import { getStyles, playRes } from './styles'
import { isDrawing, num, numbers, readTags, splitPrefix, type Tag, visible, writeTags } from './tags'

/** Lines with one text that touch or overlap in time: a frame-by-frame sign, or layers of one title. */
export interface Group { lines: Line[]; start: number; end: number }

export function groupLines(lines: Line[], gapMs: number): Group[] {
  const groups: Group[] = []
  const last = new Map<string, Group>()
  for (const l of lines) {
    const source = l.orig ?? l.text
    const key = isDrawing(source) ? `drawing ${l.style}` : visible(source)
    const g = key && !l.comment ? last.get(key) : undefined
    if (g && l.start <= g.end + gapMs && l.end >= g.start - gapMs) {
      g.lines.push(l)
      g.start = Math.min(g.start, l.start)
      g.end = Math.max(g.end, l.end)
      continue
    }
    const fresh = { lines: [l], start: l.start, end: l.end }
    groups.push(fresh)
    if (key && !l.comment) last.set(key, fresh)
  }
  return groups
}

export const sameTiming = (lines: Line[]): boolean =>
  lines.every((l) => l.start === lines[0].start && l.end === lines[0].end)

const prefixOf = (l: Line): string => splitPrefix(shownText(l), l.orig ?? l.text)[0]

/** The original gets the same tags: it is the reference for the tags of the translation. */
export function withPrefix(l: Line, prefix: string): Line {
  const swap = (text: string): string => prefix + splitPrefix(text, l.orig ?? l.text)[1]
  return { ...l, text: l.text || l.orig === null ? swap(l.text) : '', orig: l.orig === null ? null : swap(l.orig) }
}

export const editTags = (l: Line, change: (tags: Tag[]) => Tag[]): Line => withPrefix(l, writeTags(change(readTags(prefixOf(l)))))
export const tagsOf = (l: Line): Tag[] => readTags(prefixOf(l))

/** Of equal tags the last one works. */
export function setTag(tags: Tag[], name: string, value: string | null): Tag[] {
  if (value === null) return tags.filter((t) => t.name !== name)
  const at = tags.findLastIndex((t) => t.name === name)
  if (at >= 0) return tags.flatMap((t, i) => (i === at ? [{ name, value }] : t.name === name ? [] : [t]))
  // A tag after an animation would override it.
  const animation = tags.findIndex((t) => t.name === 't')
  const before = animation < 0 ? tags.length : animation
  return [...tags.slice(0, before), { name, value }, ...tags.slice(before)]
}

type Kind = keyof Settings['signs']['tolerance']
const ANIMATED: Record<string, Kind> = {
  pos: 'position', fscx: 'size', fscy: 'size', fs: 'size', frx: 'angle', fry: 'angle', frz: 'angle', fr: 'angle',
  alpha: 'color', '1a': 'color', '2a': 'color', '3a': 'color', '4a': 'color',
  c: 'color', '1c': 'color', '2c': 'color', '3c': 'color', '4c': 'color',
  fax: 'other', fay: 'other', fsp: 'other', bord: 'other', xbord: 'other', ybord: 'other',
  shad: 'other', xshad: 'other', yshad: 'other', blur: 'other'
}
/** Lines that already move or fade are left as they are. */
const HAS_MOTION = new Set(['move', 't', 'fad', 'fade'])

/** Neighbour frames meet exactly. The rest is the 10 ms rounding of .ass times. */
const TOUCH_MS = 15

/** A longer line stands still: not a frame of a motion. */
const LONG_MS = 100

/** "time" is the moment of the video frame that shows the line. Line times are rounded, so they are too rough for motion.
 * "shown" are the moments when the values must be right: the first and the last video frame of a long line.
 */
interface Frame { line: Line; tags: Tag[]; values: number[][]; time: number; shown: number[] }

function readValue(tag: Tag): number[] {
  if (ANIMATED[tag.name] !== 'color') return numbers(tag.value)
  const hex = tag.value.replace(/[&H]/gi, '')
  return (hex.length % 2 ? `0${hex}` : hex).match(/../g)?.map((h) => parseInt(h, 16)) ?? []
}

function toFrame(line: Line, fps: number): Frame | null {
  const tags = tagsOf(line)
  if (tags.some((t) => HAS_MOTION.has(t.name))) return null
  // A line is on screen from the first frame at or after its start to the last frame before its end.
  const frameAfter = (ms: number): number => Math.ceil((ms * fps) / 1000 - 0.01)
  const [from, to] = [frameAfter(line.start), frameAfter(line.end) - 1].map((n) => n * (1000 / fps))
  const time = (from + to) / 2
  const shown = line.end - line.start >= LONG_MS ? [from, to] : [time]
  return { line, tags, values: tags.map((t) => (ANIMATED[t.name] ? readValue(t) : [])), time, shown }
}

/** Everything that an animation cannot change must be equal in all frames. */
const fixedPart = ({ line: l, tags, values }: Frame): string => JSON.stringify([
  l.layer, l.style, l.marginL, l.marginR, l.marginV, l.effect,
  splitPrefix(shownText(l), l.orig ?? l.text)[1], tags.map((t, i) => [t.name, ANIMATED[t.name] ? values[i].length : t.value])
])

/** Shortest way around: 359 degrees to 1 degree is a step of 2. */
const angleNear = (angle: number, to: number): number => angle + Math.round((to - angle) / 360) * 360

function isLinear(frames: Frame[], tolerance: Record<Kind, number>): boolean {
  const first = frames[0]
  const last = frames.at(-1)!
  return frames.every((f) => f.shown.every((time) => {
    const part = Math.min(1, Math.max(0, (time - first.time) / (last.time - first.time || 1)))
    return f.tags.every((t, i) => f.values[i].every((v, k) => {
      const kind = ANIMATED[t.name]
      const a = first.values[i][k]
      return Math.abs(a + (last.values[i][k] - a) * part - v) <= tolerance[kind]
    }))
  }))
}

function animate(frames: Frame[]): Line {
  const first = frames[0]
  const last = frames.at(-1)!
  const times = `${Math.round(first.time - first.line.start)},${Math.round(last.time - first.line.start)}`
  const changed = first.tags.map((_, i) => first.values[i].join() !== last.values[i].join())
  const tags = first.tags.map((t, i) => t.name === 'pos' && changed[i]
    ? { name: 'move', value: `(${[...first.values[i], ...last.values[i]].map(num).join(',')},${times})` }
    : t)
  const target = last.tags.filter((t, i) => changed[i] && t.name !== 'pos').map((t) =>
    ANIMATED[t.name] === 'angle' ? { ...t, value: num(last.values[last.tags.indexOf(t)][0]) } : t)
  if (target.length) tags.push({ name: 't', value: `(${times},${writeTags(target).slice(1, -1)})` })
  return { ...withPrefix(first.line, writeTags(tags)), id: newId(), end: last.line.end }
}

/** As few lines as the tolerance allows. A line that fits nowhere stays unchanged. */
export function mergeFrames(lines: Line[], cfg: Settings['signs'], fps: number): Line[] {
  const out: Line[] = []
  /** Copies of a sign on one layer look the same to fixedPart: each has its own chain. */
  const chains = new Map<string, Frame[][]>()
  const flush = (chain: Frame[]): void => {
    let rest = chain
    while (rest.length) {
      let size = 1
      while (size < rest.length && isLinear(rest.slice(0, size + 1), cfg.tolerance)) size++
      out.push(size > 1 ? animate(rest.slice(0, size)) : rest[0].line)
      rest = rest.slice(size)
    }
  }
  for (const line of [...lines].sort((a, b) => a.start - b.start)) {
    const frame = toFrame(line, fps)
    if (!frame) { out.push(line); continue }
    const key = fixedPart(frame)
    const chain = chains.get(key)?.find((c) => Math.abs(line.start - c.at(-1)!.line.end) <= TOUCH_MS)
    if (chain) {
      const previous = chain.at(-1)!
      frame.values = frame.values.map((v, i) => ANIMATED[frame.tags[i].name] === 'angle'
        ? v.map((a, k) => angleNear(a, previous.values[i][k])) : v)
      chain.push(frame)
    } else {
      chains.set(key, [...(chains.get(key) ?? []), [frame]])
    }
  }
  for (const list of chains.values()) list.forEach(flush)
  return out.sort((a, b) => a.start - b.start)
}

export interface Point { x: number; y: number }

/** 1-9 as on the number pad: 2 = bottom centre, 8 = top centre. */
export function alignmentOf(l: Line, head: string): number {
  const style = getStyles(head).find((s) => s.name === l.style)
  const tag = tagsOf(l).find((t) => t.name === 'an' || t.name === 'a')
  // The old tag counts 1-3 at the bottom, 5-7 at the top and 9-11 in the middle.
  const old = tag?.name === 'a' ? Number(tag.value) : 0
  if (old) return (old & 3) + (old & 4 ? 6 : old & 8 ? 3 : 0) || 2
  return Number(tag?.value ?? style?.alignment) || 2
}

/** Where libass puts a line that has no \pos. */
export function defaultPoint(l: Line, head: string): Point {
  const { width, height } = playRes(head)
  const style = getStyles(head).find((s) => s.name === l.style) ?? {}
  const margin = (own: string, field: string): number => Number(own) || Number(style[field]) || 0
  const align = alignmentOf(l, head)
  const left = margin(l.marginL, 'marginl')
  const right = width - margin(l.marginR, 'marginr')
  const vertical = margin(l.marginV, 'marginv')
  return {
    x: [left, (left + right) / 2, right][(align - 1) % 3],
    y: [height - vertical, height / 2, vertical][Math.floor((align - 1) / 3)]
  }
}

export interface SignPath { from: Point; to: Point | null; times: number[] }

export function pathOf(l: Line, head: string): SignPath {
  const tag = tagsOf(l).find((t) => t.name === 'move' || t.name === 'pos')
  const [x, y, x2, y2, ...times] = numbers(tag?.value ?? '')
  if (tag?.name === 'move') return { from: { x, y }, to: { x: x2, y: y2 }, times }
  return { from: tag ? { x, y } : defaultPoint(l, head), to: null, times: [] }
}

/** The position tag keeps its place: the rest of the line does not change. */
export function withPath(l: Line, { from, to, times }: SignPath): Line {
  const tag = to
    ? { name: 'move', value: `(${[from.x, from.y, to.x, to.y, ...times].map(num).join(',')})` }
    : { name: 'pos', value: `(${num(from.x)},${num(from.y)})` }
  return editTags(l, (tags) => {
    const at = tags.findIndex((t) => t.name === 'move' || t.name === 'pos')
    return at < 0 ? [...tags, tag] : tags.map((t, i) => (i === at ? tag : t))
  })
}

export function pointAt({ from, to, times }: SignPath, l: Line, now: number): Point {
  if (!to) return from
  const [start, end] = times.length === 2 && times[1] > times[0] ? times : [0, l.end - l.start]
  const part = Math.min(1, Math.max(0, (now - l.start - start) / (end - start || 1)))
  return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part }
}

/** With its path, rotation centre and rectangular clip. */
export function shiftSign(l: Line, head: string, by: Point): Line {
  const path = pathOf(l, head)
  const move = (p: Point): Point => ({ x: p.x + by.x, y: p.y + by.y })
  const moved = withPath(l, { ...path, from: move(path.from), to: path.to && move(path.to) })
  const shifted = (points: string): string => `(${numbers(points).map((v, i) => num(v + (i % 2 ? by.y : by.x))).join(',')})`
  return editTags(moved, (tags) => tags.map((t) => {
    if (t.name === 't') return { ...t, value: t.value.replace(/(\\i?clip)(\([-\d.\s,]+\))/g, (_, name, box) => name + shifted(box)) }
    const isBox = /clip$/.test(t.name) && /^\([-\d.\s,]+\)$/.test(t.value)
    return t.name === 'org' || isBox ? { ...t, value: shifted(t.value) } : t
  }))
}

/** The margins of the style apply again. */
export const withAlignment = (l: Line, alignment: number): Line =>
  editTags(l, (tags) => setTag(tags.filter((t) => !['pos', 'move', 'org', 'a'].includes(t.name)), 'an', String(alignment)))

export interface Snap { point: Point; /** Lines to show, when the point stuck to them. */ guideX: number | null; guideY: number | null }

/** To the nearest guide on each axis. */
export function snapPoint(p: Point, guides: { x: number[]; y: number[] }, distance: number): Snap {
  const nearest = (value: number, options: number[]): number | null => {
    const best = options.reduce<number | null>((a, b) => (a === null || Math.abs(b - value) < Math.abs(a - value) ? b : a), null)
    return best !== null && Math.abs(best - value) <= distance ? best : null
  }
  const guideX = nearest(p.x, guides.x)
  const guideY = nearest(p.y, guides.y)
  return { point: { x: guideX ?? p.x, y: guideY ?? p.y }, guideX, guideY }
}

export interface SignLook { fontSize: number; fadeIn: number; fadeOut: number }

interface Shape { fontSize: number; scaleX: number; scaleY: number; angle: number }

export function styleOf(l: Line, head: string): Shape {
  const style = getStyles(head).find((s) => s.name === l.style) ?? {}
  return {
    fontSize: Number(style.fontsize) || 20, scaleX: Number(style.scalex) || 100,
    scaleY: Number(style.scaley) || 100, angle: Number(style.angle) || 0
  }
}

/** The shape at the start of the line. */
export function baseOf(l: Line, head: string): Shape {
  const style = styleOf(l, head)
  const tags = tagsOf(l)
  const read = (names: string[], fallback: number): number => {
    const own = tags.findLast((t) => names.includes(t.name))
    return (own && numbers(own.value)[0]) ?? fallback
  }
  return {
    fontSize: read(['fs'], style.fontSize), scaleX: read(['fscx'], style.scaleX),
    scaleY: read(['fscy'], style.scaleY), angle: read(['frz', 'fr'], style.angle)
  }
}

export function lookOf(l: Line, head: string): SignLook {
  const [fadeIn = 0, fadeOut = 0] = numbers(tagsOf(l).find((t) => t.name === 'fad')?.value ?? '')
  return { fontSize: baseOf(l, head).fontSize, fadeIn, fadeOut }
}

export function withLook(l: Line, head: string, patch: Partial<SignLook>): Line {
  const look = { ...lookOf(l, head), ...patch }
  return editTags(l, (tags) => {
    const next = patch.fontSize ? setTag(tags, 'fs', num(patch.fontSize)) : tags
    if (patch.fadeIn === undefined && patch.fadeOut === undefined) return next
    return setTag(next, 'fad', look.fadeIn || look.fadeOut ? `(${num(look.fadeIn)},${num(look.fadeOut)})` : null)
  })
}
