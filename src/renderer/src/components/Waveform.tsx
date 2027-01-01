import { useEffect, useRef } from 'react'
import type { Segment, Status } from '../../../shared/document'
import { type Lane, layLanes } from '../../../shared/lanes'
import { type Group, sameTiming } from '../../../shared/signs'
import { isDrawing, visible } from '../../../shared/tags'
import { formatDuration, rulerStep } from '../../../shared/time'
import {
  editLines, editor, groupOf, groups, markSegment, MIN_LENGTH_MS, select, selectedLines, setSelection, shiftLines, toggleSelection
} from '../state/editor'
import { clip } from '../state/clip'
import { layout } from '../state/layout'
import { fail } from '../state/notice'
import { player } from '../state/player'
import { project } from '../state/project'
import { settings } from '../state/settings'
import { ClipBar } from './ClipBar'

/** click = the box is too narrow to drag. */
type Part = 'start' | 'end' | 'body' | 'click'
interface Span { start: number; end: number }
interface Target { group?: Group; song?: Segment; part: Part }
interface Drag extends Target, Span { x: number; moved: boolean; /** Move together. */ groups: Set<Group> }
/** A selection frame. Starts at a time: it stays in place when the view scrolls. */
interface Band { time: number; y: number; toX: number; toY: number; moved: boolean; /** For a click without a drag. */ group?: Group; ctrl: boolean; shift: boolean }
interface Scrub { x: number; fromX: number; /** From the pointer to the playhead. */ offset: number; moved: boolean; wasPlaying: boolean; /** Last sent to the video. */ time: number | null }

const FLAG_HALF = 6
/** A playhead dragged this close to a side scrolls the view. */
const SCROLL_ZONE = 30
const SONG_HEIGHT = 16
/** Fits one row of text. More lanes than fit are scrolled. */
const MIN_LANE_HEIGHT = 22
const GRAB = 6
const MIN_DRAG = 3
/** In narrower boxes a click would change the time by accident. */
const MIN_DRAG_WIDTH = 48
const MIDDLE_BUTTON = 1
/** The part of the remaining way in one frame. */
const EASING = 0.16
/** A bigger change of time between frames is a seek. */
const SEEK_MS = 300
const MS_PER_PEAK = 10
const SCALE = { min: 0.002, max: 1 }
const COLORS: Record<Status, string> = { '': '110,118,135', ai: '79,140,255', doubt: '235,170,50', ok: '64,180,110' }

/** The part of the view that can be empty at each end. */
const MAX_EMPTY = 0.1

/** Glides from "start" to "target". Does not follow the playback after the user moved it. */
const scroll = { /** Pixels, for places with more lanes than fit. */ top: 0, start: 0, target: 0, isFree: false, lastTime: 0 }
const duration = (): number => Math.max(project.get().video?.duration ?? 0, groups().reduce((end, g) => Math.max(end, g.end), 0))
const lastStart = (span: number): number => Math.max(0, duration() - span + span * MAX_EMPTY)
function jumpTo(ms: number, width: number): void {
  const span = width / layout.get().waveScale
  scroll.start = scroll.target = Math.min(lastStart(span), Math.max(-span * MAX_EMPTY, ms))
  scroll.isFree = true
}

function moveView(width: number, isDragging: boolean): void {
  const now = player.time()
  const span = width / layout.get().waveScale
  const hasSeeked = Math.abs(now - scroll.lastTime) > SEEK_MS
  const isMoving = now !== scroll.lastTime
  scroll.lastTime = now
  if (hasSeeked) scroll.isFree = false
  if (isDragging) return
  // Still while the playhead is between the margins, moves with it at a margin.
  const margin = (span * settings().playback.marginPercent) / 100
  const at = now - scroll.target
  const isVisible = at >= 0 && at <= span
  if (!scroll.isFree && isMoving && (at < margin || at > span - margin)) {
    const place = !isVisible ? span / 2 : at < margin ? margin : span - margin
    scroll.target = Math.min(lastStart(span), Math.max(0, now - place))
  }
  const rest = scroll.target - scroll.start
  // A far jump has nothing to show on the way.
  scroll.start = Math.abs(rest) > span * 3 || Math.abs(rest) * layout.get().waveScale < 0.3 ? scroll.target : scroll.start + rest * EASING
}

let lanesOf: { groups: Group[]; lanes: Map<Group, Lane> } | null = null
function lanes(): Map<Group, Lane> {
  const all = groups()
  if (lanesOf?.groups !== all) lanesOf = { groups: all, lanes: layLanes(all.filter((g) => !g.lines[0].comment)) }
  return lanesOf.lanes
}

interface Place { top: number; height: number; /** What does not fit in this crowded part. */ hidden: number }

/** Lines that sound together are one under another. */
function placeOf(group: Group, height: number): Place {
  const { index, count } = lanes().get(group) ?? { index: 0, count: 1 }
  const room = height - SONG_HEIGHT
  const size = Math.max(MIN_LANE_HEIGHT, room / count)
  const hidden = Math.max(0, size * count - room)
  return { top: SONG_HEIGHT + index * size - Math.min(scroll.top, hidden), height: size, hidden }
}

const isInView = (span: Span, width: number): boolean => toX(span.end) >= 0 && toX(span.start) <= width
/** How far the visible part can scroll down. */
const hiddenHeight = (width: number, height: number): number =>
  Math.max(0, ...groups().filter((g) => !g.lines[0].comment && isInView(g, width)).map((g) => placeOf(g, height).hidden))
const scrollLanes = (to: number, { clientWidth, clientHeight }: HTMLCanvasElement): void => {
  scroll.top = Math.min(hiddenHeight(clientWidth, clientHeight), Math.max(0, to))
}

const toX = (ms: number): number => (ms - scroll.start) * layout.get().waveScale
const toMs = (x: number): number => scroll.start + x / layout.get().waveScale

function drawPeaks(g: CanvasRenderingContext2D, peaks: Uint8Array, width: number, height: number): void {
  const middle = SONG_HEIGHT + (height - SONG_HEIGHT) / 2
  g.fillStyle = '#6b7488'
  for (let x = Math.max(0, Math.ceil(toX(0))); x < width; x++) {
    const from = Math.floor(toMs(x) / MS_PER_PEAK)
    const to = Math.max(from + 1, Math.floor(toMs(x + 1) / MS_PER_PEAK))
    let loudest = 0
    for (let i = from; i < to && i < peaks.length; i++) loudest = Math.max(loudest, peaks[i])
    // The square root makes quiet speech visible next to loud music.
    const y = Math.max(0.5, Math.sqrt(loudest / 255) * (height - SONG_HEIGHT) * 0.47)
    g.fillRect(x, middle - y, 1, y * 2)
  }
}

function drawSong(g: CanvasRenderingContext2D, name: string, { start, end }: Span): void {
  g.fillStyle = '#8052c4'
  g.fillRect(toX(start), 0, toX(end) - toX(start), SONG_HEIGHT - 2)
  g.fillStyle = '#fff'
  if (toX(end) > 0) g.fillText(name, Math.max(4, toX(start) + 4), 11)
}

function drawGroup(g: CanvasRenderingContext2D, group: Group, span: Span, { top, height, hidden }: Place, isTouched: boolean): void {
  const { active, selected } = editor.get()
  const [line] = group.lines
  const isActive = group.lines.some((l) => l.id === active)
  const isSelected = isTouched || group.lines.some((l) => selected.has(l.id))
  const [a, b] = [toX(span.start), toX(span.end)]
  const edge = isActive ? 2 : 1
  // A gap between the lanes: boxes of one colour must not merge.
  const h = height - (height < g.canvas.clientHeight - SONG_HEIGHT || hidden ? 2 : 0)
  // Dims the sound behind the box: the text must be readable.
  g.fillStyle = '#12131790'
  g.fillRect(a, top, b - a, h)
  g.fillStyle = `rgba(${COLORS[line.status]},${isActive ? 0.55 : isSelected ? 0.36 : 0.2})`
  g.fillRect(a, top, b - a, h)
  g.fillStyle = `rgb(${COLORS[line.status]})`
  g.fillRect(a, top, edge, h)
  g.fillRect(b - edge, top, edge, h)
  if (isSelected) {
    g.strokeStyle = '#ffffffb0'
    g.lineWidth = 1
    g.strokeRect(a + 0.5, top + 0.5, Math.max(1, b - a - 1), h - 1)
  }
  if (b - a < 30) return
  g.save()
  g.beginPath()
  g.rect(a, top, b - a - 3, h)
  g.clip()
  const text = line.text || line.orig || ''
  const label = isDrawing(text) ? 'Малюнок' : visible(text)
  const x = Math.max(5, a + 5)
  g.strokeStyle = '#121317c0'
  g.lineWidth = 3
  g.lineJoin = 'round'
  g.strokeText(label, x, top + 14)
  g.fillStyle = '#e6e8ee'
  g.fillText(label, x, top + 14)
  g.restore()
}

function prepare(canvas: HTMLCanvasElement): { g: CanvasRenderingContext2D; width: number; height: number } {
  const { clientWidth: width, clientHeight: height } = canvas
  const size = [Math.round(width * devicePixelRatio), Math.round(height * devicePixelRatio)]
  if (canvas.width !== size[0] || canvas.height !== size[1]) [canvas.width, canvas.height] = size
  const g = canvas.getContext('2d')!
  g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
  g.fillStyle = '#121317'
  g.fillRect(0, 0, width, height)
  return { g, width, height }
}

function drawOverview(canvas: HTMLCanvasElement, viewWidth: number, duration: number): void {
  const { g, width, height } = prepare(canvas)
  const x = (ms: number): number => (ms / duration) * width
  g.fillStyle = '#8052c4'
  for (const s of editor.get().doc.segments) g.fillRect(x(s.start), 0, x(s.end) - x(s.start), 3)
  for (const { lines: [line], start, end } of groups()) {
    if (line.comment) continue
    g.fillStyle = `rgba(${COLORS[line.status]},.8)`
    g.fillRect(x(start), 6, Math.max(1, x(end) - x(start)), height - 9)
  }
  const span = Math.max(6, x(viewWidth / layout.get().waveScale))
  g.fillStyle = '#ffffff2e'
  g.fillRect(x(scroll.start), 0, span, height)
  g.strokeStyle = '#ffffffb0'
  g.strokeRect(x(scroll.start) + 0.5, 0.5, span - 1, height - 1)
  g.fillStyle = '#ff5a5a'
  g.fillRect(x(player.time()) - 1, 0, 2, height)
}

function drawRuler(canvas: HTMLCanvasElement): void {
  const { g, width, height } = prepare(canvas)
  const { waveScale } = layout.get()
  const big = rulerStep(waveScale, 64, 1000)
  const small = rulerStep(waveScale, 7)
  const end = Math.min(duration(), toMs(width))
  g.font = '10px "Segoe UI"'
  // A label that starts left of the view can be partly visible.
  for (let ms = Math.max(0, Math.floor(toMs(0) / big) * big); ms <= end; ms += small) {
    const isBig = ms % big === 0
    const x = Math.round(toX(ms))
    g.fillStyle = isBig ? '#6b7488' : '#3d4350'
    g.fillRect(x, isBig ? 4 : height - 4, 1, height)
    if (!isBig) continue
    g.fillStyle = '#9aa2b4'
    g.fillText(formatDuration(ms), x + 4, 11)
  }
  const x = toX(player.time()) + 0.75
  g.fillStyle = '#ff5a5a'
  g.beginPath()
  g.moveTo(x - FLAG_HALF, 2)
  g.lineTo(x + FLAG_HALF, 2)
  g.lineTo(x + FLAG_HALF, height - 7)
  g.lineTo(x, height)
  g.lineTo(x - FLAG_HALF, height - 7)
  g.fill()
}

/** Runs in every frame: at a side a still pointer also scrolls the view. */
function moveScrub(scrub: Scrub, width: number): void {
  const { x } = scrub
  const past = x < SCROLL_ZONE ? x - SCROLL_ZONE : Math.max(0, x - width + SCROLL_ZONE)
  if (scrub.moved && past) jumpTo(scroll.start + (Math.max(-60, Math.min(60, past)) * 0.4) / layout.get().waveScale, width)
  const inView = toMs(Math.min(width, Math.max(0, x + scrub.offset)))
  const time = Math.min(project.get().video?.duration ?? 0, Math.max(0, inView))
  if (time === scrub.time) return
  scrub.time = time
  player.seek(time)
}

function touched(band: Band, height: number): Group[] {
  const [from, to] = [band.time, toMs(band.toX)].sort((a, b) => a - b)
  const [top, bottom] = [band.y, band.toY].sort((a, b) => a - b)
  return groups().filter((g) => {
    if (g.lines[0].comment || g.end < from || g.start > to) return false
    const place = placeOf(g, height)
    return place.top <= bottom && place.top + place.height >= top
  })
}

function draw(canvas: HTMLCanvasElement, peaks: Uint8Array | null, drag: Drag | null, band: Band | null): void {
  const { g, width, height } = prepare(canvas)
  g.font = '11px "Segoe UI"'

  const now = player.time()
  if (peaks) drawPeaks(g, peaks, width, height)
  for (const song of editor.get().doc.segments) drawSong(g, song.name, drag?.song === song ? drag : song)
  g.save()
  g.beginPath()
  g.rect(0, SONG_HEIGHT, width, height)
  g.clip()
  let hidden = 0
  const marked = new Set(band?.moved ? touched(band, height) : [])
  const by = drag?.group ? drag.start - drag.group.start : 0
  for (const group of groups()) {
    const span = drag?.group === group ? drag : drag?.groups.has(group) ? { start: group.start + by, end: group.end + by } : group
    if (group.lines[0].comment || !isInView(span, width)) continue
    const place = placeOf(group, height)
    hidden = Math.max(hidden, place.hidden)
    drawGroup(g, group, span, place, marked.has(group))
  }
  if (hidden) {
    const room = height - SONG_HEIGHT
    const size = (room * room) / (room + hidden)
    g.fillStyle = '#ffffff70'
    g.fillRect(width - 5, SONG_HEIGHT + (Math.min(scroll.top, hidden) / hidden) * (room - size), 4, size)
  }
  g.restore()
  // Outside the episode.
  g.fillStyle = '#0009'
  g.fillRect(0, 0, toX(0), height)
  g.fillRect(toX(duration()), 0, width, height)
  const { range } = clip.get()
  if (range) drawClip(g, range, height)
  if (band?.moved) {
    const x = toX(band.time)
    g.fillStyle = '#4f8cff33'
    g.fillRect(x, band.y, band.toX - x, band.toY - band.y)
    g.strokeStyle = '#4f8cff'
    g.lineWidth = 1
    g.strokeRect(x, band.y, band.toX - x, band.toY - band.y)
  }
  g.fillStyle = '#ff5a5a'
  g.fillRect(toX(now), 0, 1.5, height)
}

function drawClip(g: CanvasRenderingContext2D, { start, end }: Span, height: number): void {
  const [a, b] = [toX(start), toX(end)]
  g.fillStyle = '#ffd24a2e'
  g.fillRect(a, 0, b - a, height)
  g.fillStyle = '#ffd24a'
  g.fillRect(a, 0, 2, height)
  g.fillRect(b - 2, 0, 2, height)
}

/** The edge of the marked clip under the pointer, as the opposite edge, which stays in place. */
function clipAnchor(x: number): number | null {
  const { range } = clip.get()
  if (!range) return null
  if (Math.abs(x - toX(range.end)) <= GRAB) return range.start
  return Math.abs(x - toX(range.start)) <= GRAB ? range.end : null
}

function markClip(anchor: number, x: number): void {
  // The subtitles can end after the video.
  const inside = (ms: number): number => Math.round(Math.min(project.get().video?.duration ?? 0, Math.max(0, ms)))
  const [start, end] = [inside(anchor), inside(toMs(x))].sort((a, b) => a - b)
  if (end - start >= MIN_LENGTH_MS) clip.set({ range: { start, end } })
}

function partAt({ start, end }: Span, x: number): Part | null {
  const [a, b] = [toX(start), toX(end)]
  if (b - a < MIN_DRAG_WIDTH) return x >= a - 1 && x <= b + 1 ? 'click' : null
  if (Math.abs(x - a) <= GRAB && x < (a + b) / 2) return 'start'
  if (Math.abs(x - b) <= GRAB) return 'end'
  return x > a && x < b ? 'body' : null
}

function targetAt(x: number, y: number, height: number): Target | null {
  const { doc, active } = editor.get()
  if (y < SONG_HEIGHT) {
    for (const song of doc.segments) {
      const part = partAt(song, x)
      if (part) return { song, part }
    }
    return null
  }
  // The active line wins where the edges of two lines meet.
  const current = active === null ? undefined : groupOf(active)
  for (const group of [...(current ? [current] : []), ...groups()]) {
    if (group.lines[0].comment) continue
    const place = placeOf(group, height)
    const part = y >= place.top && y < place.top + place.height ? partAt(group, x) : null
    // Frames of a sign keep their lengths: only the whole sign can move.
    if (part) return { group, part: part === 'click' || sameTiming(group.lines) ? part : 'body' }
  }
  return null
}

function dragTo(drag: Drag, x: number): void {
  const from = (drag.group ?? drag.song)!
  const first = Math.min(from.start, ...[...drag.groups].map((g) => g.start))
  const by = Math.max(drag.part === 'end' ? -from.end : -first, Math.round((x - drag.x) / layout.get().waveScale))
  if (drag.part === 'body') [drag.start, drag.end] = [from.start + by, from.end + by]
  else if (drag.part === 'start') drag.start = Math.min(from.end - MIN_LENGTH_MS, from.start + by)
  else drag.end = Math.max(from.start + MIN_LENGTH_MS, from.end + by)
}

function applyDrag({ group, groups: moving, song, part, start, end }: Drag): void {
  if (song) markSegment(song.name, { start, end })
  else if (group && part === 'body') shiftLines([...moving].flatMap((g) => g.lines), start - group.start)
  else if (group) editLines(group.lines, (l) => ({ ...l, start, end }))
}

/** From the active group, in the order of time. */
function selectUpTo(group: Group): void {
  const { active } = editor.get()
  const from = active === null ? undefined : groupOf(active)
  if (!from) { select(group.lines); return }
  const [a, b] = [from.start, group.start].sort((x, y) => x - y)
  const range = groups().filter((g) => g === from || g === group || (!g.lines[0].comment && g.start >= a && g.start <= b))
  setSelection(new Set(range.flatMap((g) => g.lines.map((l) => l.id))))
}

function applyBand(band: Band, height: number): void {
  const { group, ctrl, shift } = band
  if (band.moved) {
    const lines = touched(band, height).flatMap((g) => g.lines)
    if (ctrl || shift) setSelection(new Set([...editor.get().selected, ...lines.map((l) => l.id)]))
    else select(lines)
  } else if (group && ctrl) toggleSelection(group.lines)
  else if (group && shift) selectUpTo(group)
  else if (!ctrl && !shift) player.seek(toMs(band.toX))
}

export function Waveform() {
  const { video } = project.use()
  const { active } = editor.use()
  const canvas = useRef<HTMLCanvasElement>(null)
  const peaks = useRef<Uint8Array | null>(null)
  const overview = useRef<HTMLCanvasElement>(null)
  const ruler = useRef<HTMLCanvasElement>(null)
  const scrub = useRef<Scrub | null>(null)
  const drag = useRef<Drag | null>(null)
  const band = useRef<Band | null>(null)
  /** The fixed edge of the clip that the user marks. */
  const clipDrag = useRef<{ anchor: number; x: number; moved: boolean } | null>(null)
  /** Where the middle button grabbed the view. */
  const pan = useRef<{ x: number; y: number; start: number; top: number } | null>(null)

  useEffect(() => {
    peaks.current = null
    clip.set({ range: null })
    if (!video) return
    let isCurrent = true
    window.api.peaks(video.path).then((p) => { if (isCurrent) peaks.current = p }).catch(fail)
    return () => { isCurrent = false }
  }, [video])
  // The selected line can be in a lane that is scrolled away.
  useEffect(() => {
    const group = active === null ? undefined : groupOf(active)
    if (!group || !canvas.current || drag.current) return
    const height = canvas.current.clientHeight
    const { index } = lanes().get(group) ?? { index: 0 }
    const place = placeOf(group, height)
    if (!place.hidden) return
    const top = index * place.height
    scroll.top = Math.min(top, Math.max(top + place.height - (height - SONG_HEIGHT), Math.min(scroll.top, place.hidden)))
  }, [active])
  useEffect(() => {
    let frame = 0
    const tick = (): void => {
      if (canvas.current) {
        if (scrub.current) moveScrub(scrub.current, canvas.current.clientWidth)
        moveView(canvas.current.clientWidth, scrub.current !== null || drag.current !== null || band.current !== null || pan.current !== null || clipDrag.current !== null)
        draw(canvas.current, peaks.current, drag.current, band.current)
        if (ruler.current) drawRuler(ruler.current)
        const { video: opened } = project.get()
        if (overview.current && opened) drawOverview(overview.current, canvas.current.clientWidth, opened.duration)
      }
      frame = requestAnimationFrame(tick)
    }
    tick()
    // A new press of Play means "show me what sounds".
    const follow = (): void => { scroll.isFree = false }
    player.el?.addEventListener('play', follow)
    return () => { cancelAnimationFrame(frame); player.el?.removeEventListener('play', follow) }
  }, [video])

  const moveOverview = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!video || !canvas.current) return
    const box = e.currentTarget.getBoundingClientRect()
    const span = canvas.current.clientWidth / layout.get().waveScale
    jumpTo(((e.clientX - box.left) / box.width) * video.duration - span / 2, canvas.current.clientWidth)
  }

  const pointOf = (e: React.PointerEvent | React.WheelEvent): { x: number; y: number } => {
    const box = canvas.current!.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }
  const onWheel = (e: React.WheelEvent): void => {
    const wave = canvas.current!
    const { waveScale } = layout.get()
    if (e.shiftKey) { scrollLanes(scroll.top + (e.deltaY || e.deltaX) / 2, wave); return }
    if (!e.ctrlKey) { jumpTo(scroll.start + (e.deltaY || e.deltaX) / waveScale, wave.clientWidth); return }
    const { x } = pointOf(e)
    const under = toMs(x)
    const next = Math.min(SCALE.max, Math.max(SCALE.min, waveScale * (e.deltaY < 0 ? 1.25 : 0.8)))
    layout.set({ waveScale: next })
    const { isFree } = scroll
    jumpTo(under - x / next, wave.clientWidth)
    scroll.isFree = isFree
  }
  return (
    <div className="timeline">
    <canvas ref={ruler} className="ruler" data-tip="Перетягніть, щоб змінити поточний час" onWheel={onWheel}
      onPointerDown={(e) => {
        if (e.button !== 0 || !video || !player.el) return
        e.currentTarget.setPointerCapture(e.pointerId)
        const { x } = pointOf(e)
        const offset = toX(player.time()) - x
        const wasPlaying = !player.el.paused
        // Otherwise the playhead runs away from a still pointer.
        player.el.pause()
        scroll.target = scroll.start
        scrub.current = { x, fromX: x, offset: Math.abs(offset) <= FLAG_HALF + 1 ? offset : 0, moved: false, wasPlaying, time: null }
      }}
      onPointerMove={(e) => {
        const s = scrub.current
        if (!s) return
        s.x = pointOf(e).x
        s.moved ||= Math.abs(s.x - s.fromX) > MIN_DRAG
      }}
      onLostPointerCapture={() => {
        const s = scrub.current
        if (!s) return
        // A fast click can end before the next frame.
        if (canvas.current) moveScrub(s, canvas.current.clientWidth)
        scrub.current = null
        scroll.isFree = false
        // At the end, play() would restart the video from 0:00.
        if (s.wasPlaying && !player.el?.ended) void player.el?.play()
      }} />
    <canvas ref={canvas} className="wave" tabIndex={0} data-tip="Виділити фрагмент: Alt + перетягування"
      onKeyDown={(e) => {
        if (!e.ctrlKey || e.code !== 'KeyA') return
        e.preventDefault()
        setSelection(new Set(groups().filter((g) => !g.lines[0].comment).flatMap((g) => g.lines.map((l) => l.id))))
      }}
      onWheel={onWheel}
      onPointerDown={(e) => {
        const { x, y } = pointOf(e)
        if (e.button === MIDDLE_BUTTON) {
          e.preventDefault()
          pan.current = { x, y, start: scroll.start, top: scroll.top }
          e.currentTarget.setPointerCapture(e.pointerId)
          e.currentTarget.style.cursor = 'grabbing'
          return
        }
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        if (e.altKey && video) {
          clipDrag.current = { anchor: clipAnchor(x) ?? toMs(x), x, moved: false }
          return
        }
        const target = targetAt(x, y, e.currentTarget.clientHeight)
        if (!target || (target.group && (e.ctrlKey || e.shiftKey))) {
          band.current = { time: toMs(x), y, toX: x, toY: y, moved: false, group: target?.group, ctrl: e.ctrlKey, shift: e.shiftKey }
          return
        }
        const { group } = target
        if (group && !group.lines.some((l) => editor.get().selected.has(l.id))) select(group.lines)
        const moving = group && target.part === 'body' ? selectedLines().flatMap((l) => groupOf(l.id) ?? []) : []
        const { start, end } = (group ?? target.song)!
        drag.current = { ...target, start, end, x, moved: false, groups: new Set(moving) }
      }}
      onPointerMove={(e) => {
        const { x, y } = pointOf(e)
        if (pan.current) {
          jumpTo(pan.current.start - (x - pan.current.x) / layout.get().waveScale, e.currentTarget.clientWidth)
          scrollLanes(pan.current.top - (y - pan.current.y), e.currentTarget)
          return
        }
        const c = clipDrag.current
        if (c) {
          c.moved ||= Math.abs(x - c.x) > MIN_DRAG
          if (c.moved) markClip(c.anchor, x)
          return
        }
        const b = band.current
        if (b) {
          b.moved ||= Math.hypot(x - toX(b.time), y - b.y) > MIN_DRAG
          b.toX = x
          b.toY = y
          return
        }
        const d = drag.current
        if (!d && e.altKey) {
          e.currentTarget.style.cursor = clipAnchor(x) === null ? 'crosshair' : 'ew-resize'
          return
        }
        if (!d) {
          const part = targetAt(x, y, e.currentTarget.clientHeight)?.part
          e.currentTarget.style.cursor = !part ? 'text' : part === 'body' || part === 'click' ? 'pointer' : 'ew-resize'
          return
        }
        if (d.part === 'click') return
        d.moved ||= Math.abs(x - d.x) > MIN_DRAG
        if (d.moved) dragTo(d, x)
      }}
      onPointerUp={(e) => {
        if (pan.current) { pan.current = null; return }
        if (clipDrag.current) { clipDrag.current = null; return }
        const b = band.current
        band.current = null
        if (b) { applyBand(b, e.currentTarget.clientHeight); return }
        const d = drag.current
        drag.current = null
        if (d?.moved) { applyDrag(d); return }
        if (!d) return
        // A click on one of several selected boxes leaves only this one.
        if (d.group && selectedLines().some((l) => groupOf(l.id) !== d.group)) select(d.group.lines)
        player.seek(toMs(pointOf(e).x))
      }} />
    <canvas ref={overview} className="overview" data-tip="Уся серія. Перетягніть рамку, щоб змінити видиму частину."
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); moveOverview(e) }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) moveOverview(e) }} />
    <ClipBar />
    </div>
  )
}
