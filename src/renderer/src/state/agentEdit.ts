import type { LibraryItem, OpenedVideo, ToolResult } from '../../../shared/api'
import { type Doc, insertLines, type Line, matrixIn, newLine, shownText, subtitlesFor } from '../../../shared/document'
import { fragmentFile, makeFragment } from '../../../shared/fragment'
import { type GivenPoint, layersOf, readLayers, setPoints } from '../../../shared/motion'
import { inSegment } from '../../../shared/segments'
import { lookOf, mergeFrames, tagsOf, withLook, withPrefix } from '../../../shared/signs'
import { changeStyle, getStyles, playRes } from '../../../shared/styles'
import { num, withoutBrokenTags, writeTags } from '../../../shared/tags'
import { originalPictures, pictureView } from '../../../shared/tracks'
import { addBackgroundTo, addShapes, describeShapes, editShapes } from './agentShapes'
import { groupById, linesById, oneRow, type Scope, shapeById } from './agentRows'
import { editInBackground, editLines, editor, markSegment, placeFragment, removeSegment, replaceSignInBackground } from './editor'
import { fonts, loadLocalFonts } from './fonts'
import { refreshLibrary } from './library'
import { player } from './player'
import { project } from './project'
import { followStyle } from './savedStyles'
import { settings } from './settings'

/** Small enough for a chat, text still readable. */
const FRAME_HEIGHT = 720
const MAX_LISTED = 150

function videoAt(time: number): OpenedVideo {
  const { video } = project.get()
  if (!video) throw new Error('No video is open')
  if (time >= video.duration) throw new Error(`The video ends at ${Math.floor(video.duration)}`)
  return video
}

/** From 0 to 1: libass stretches the script frame to the picture. */
function partOf({ x, y }: { x: number; y: number }): { x: number; y: number } {
  const { width, height } = playRes(editor.get().doc.head)
  if (x < 0 || y < 0 || x > width || y > height) throw new Error(`${x},${y} is outside the script frame ${width}x${height}`)
  return { x: x / width, y: y / height }
}

async function getColors({ time, points }: { time: number; points: { x: number; y: number }[] }): Promise<string> {
  const colors = await window.api.colors({ video: videoAt(time).path, time, matrix: matrixIn(editor.get().doc.head), points: points.map(partOf) })
  return points.map(({ x, y }, i) => `${x},${y}: ${colors[i]}`).join('\n')
}

async function readBurnedText({ time, x, y }: { time: number; x: number; y: number }): Promise<string> {
  const place = partOf({ x, y })
  const found = await window.api.catchText(videoAt(time).path, time, place.x, place.y)
  if (!found) return 'No text found there. Give a point on a letter, at a moment when the text is fully visible.'
  return `${found.start}-${found.end}: ${found.text || 'the text cannot be read, only its time is known'}`
}

async function getFrame({ time, subtitles }: { time: number; subtitles: 'none' | 'original' | 'translation' }): Promise<ToolResult> {
  const video = videoAt(time)
  const { tracks } = project.get()
  const { doc } = editor.get()
  const { videoWidth = 0, videoHeight = 0 } = player.el ?? {}
  if (!videoWidth) throw new Error('The video is not ready yet')
  const height = Math.min(FRAME_HEIGHT, videoHeight)
  const width = Math.round((videoWidth * height) / videoHeight)

  // Blu-ray subtitles are pictures: shown as on the disc, not as recognized text.
  const pictures = subtitles === 'original' ? originalPictures(tracks, doc, video.sourceTrack) : []
  const shown = pictures.find((p) => p.start <= time && time < p.end)
  const place = shown && pictureView(shown, videoWidth, videoHeight)
  const scale = place ? height / place.view.height : 1
  const image = await window.api.frame({
    video: video.path, time, width, height,
    ass: subtitles === 'none' || pictures.length ? null : subtitlesFor(doc, subtitles === 'original'),
    picture: shown && place ? {
      url: shown.colorUrl, x: (place.image.x - place.view.x) * scale, y: (place.image.y - place.view.y) * scale,
      width: place.image.width * scale, height: place.image.height * scale
    } : null
  })
  const script = playRes(doc.head)
  return { text: `Time ${time}, subtitles: ${subtitles}. The picture is ${width}x${height}, the script frame is ${script.width}x${script.height}.`, image }
}

const checkStyle = (style: string): void => {
  const names = getStyles(editor.get().doc.head).map((s) => s.name)
  if (!names.includes(style)) throw new Error(`No style "${style}". Styles: ${names.join(', ')}`)
}
/** With or without the braces. */
function readPrefix(tags: string): string {
  const inner = tags.trim().replace(/^\{(.*)\}$/, '$1')
  if (inner && (!inner.startsWith('\\') || /[{}\r\n\u2028\u2029]/.test(inner))) throw new Error(`Wrong tags: ${tags}`)
  return inner && `{${inner}}`
}
const oneName = (name: string): string => name.replace(/[,\r\n\u2028\u2029]/g, ' ')
const hasLength = (start: number, end: number): boolean => Math.round(end / 10) > Math.round(start / 10)
const checkTime = (start: number, end: number): void => {
  if (start < 0 || !hasLength(start, end)) throw new Error(`${start}-${end}: end must be after start, and times have a step of 10 ms`)
}

const getDetails = ({ id }: { id: number }): string => detailsOf(groupById(id).lines)

function detailsOf(lines: Line[]): string {
  const { doc } = editor.get()
  const layers = layersOf(lines)
  const list = lines.slice(0, MAX_LISTED).map((l) => [
    `id ${l.id}`, `${l.start}-${l.end}`, `layer ${l.layer}`, l.style, `margins ${l.marginL},${l.marginR},${l.marginV}`,
    `tags ${writeTags(tagsOf(l)) || 'none'}`, oneRow(shownText(l))
  ].join(' | '))
  if (lines.length > MAX_LISTED) list.push(`And ${lines.length - MAX_LISTED} more lines`)
  list.push(...describeShapes(lines, doc.head))
  if (!layers) return [...list, 'No points: the sign is made of frames or of lines with different times. merge_frames can help.'].join('\n')
  const points = readLayers(layers, doc.head)[0].map((k) =>
    `time ${k.time}: x ${num(k.x)}, y ${num(k.y)}, scaleX ${num(k.scaleX)}, scaleY ${num(k.scaleY)}, angle ${num(k.angle)}${k.before ? ' (jumps here)' : ''}`)
  const { fadeIn } = lookOf(layers[0][0], doc.head)
  const { fadeOut } = lookOf(layers[0].at(-1)!, doc.head)
  return [...list, `Points of the first of ${layers.length} layers:`, ...points, `Fades: in ${fadeIn}, out ${fadeOut}`].join('\n')
}

function setTiming({ items }: { items: { id: number; start: number; end: number; scope: Scope }[] }): string {
  const changed = new Map<number, { start: number; end: number }>()
  for (const { id, start, end, scope } of items) {
    checkTime(start, end)
    const lines = linesById(id, scope)
    const from = Math.min(...lines.map((l) => l.start))
    const to = Math.max(...lines.map((l) => l.end))
    const isMove = end - start === to - from
    for (const l of lines) {
      const next = isMove ? { start: l.start + start - from, end: l.end + start - from }
        : { start: l.start === from ? start : l.start, end: l.end === to ? end : l.end }
      if (!hasLength(next.start, next.end) || next.start < start || next.end > end) {
        throw new Error(`id ${id}: the lines inside this sign do not fit into ${start}-${end}. Its time now is ${from}-${to}. Change its lines with the scope "line".`)
      }
      changed.set(l.id, next)
    }
  }
  editLines(editor.get().doc.lines.filter((l) => changed.has(l.id)), (l) => ({ ...l, ...changed.get(l.id)! }))
  return 'Done'
}

function shiftRows({ from, to, by }: { from: number; to: number; by: number }): string {
  const { lines } = editor.get().doc
  const inRange = new Set(lines.slice(Math.max(0, from - 1), Math.max(0, to)).filter((l) => !l.comment).map((l) => groupById(l.id)))
  // The number of a row is the number of its first line.
  const moved = [...inRange].filter((g) => lines.indexOf(g.lines[0]) >= from - 1).flatMap((g) => g.lines)
  if (!moved.length) throw new Error('No rows in this range')
  if (moved.some((l) => l.start + by < 0)) throw new Error('A row would start before the video')
  editLines(moved, (l) => ({ ...l, start: l.start + by, end: l.end + by }))
  return `Moved lines: ${moved.length}`
}

interface NewLine { start: number; end: number; text: string; style: string; layer: number; name: string; orig?: string; tags: string; status: 'ai' | 'doubt' }

function addLines({ items }: { items: NewLine[] }): string {
  const added = items.map(({ start, end, text, style, layer, name, orig, tags, status }) => {
    checkTime(start, end)
    checkStyle(style)
    if (!text.trim()) throw new Error(`${start}-${end}: the text is empty`)
    if (orig !== undefined && /[{}]/.test(text + orig)) throw new Error('A line with "orig" can have tags only in "tags"')
    const prefix = readPrefix(tags)
    const write = (s: string): string => prefix + withoutBrokenTags(s.replace(/\r?\n|[\r\u2028\u2029]/g, '\\N'))
    return newLine({ start, end, style, layer: String(layer), name: oneName(name), status, text: write(text), orig: orig?.trim() ? write(orig) : null })
  })
  // From the last one: a line goes before the lines with the same start.
  editInBackground((doc) => ({ ...doc, lines: added.reduceRight((lines, l) => insertLines(lines, [l]), doc.lines) }))
  return added.map((l) => `id ${l.id} | ${l.start}-${l.end} | ${shownText(l)}`).join('\n')
}

function deleteLines({ ids, scope }: { ids: number[]; scope: Scope }): string {
  const gone = new Set(ids.flatMap((id) => linesById(id, scope)).map((l) => l.id))
  editInBackground((doc) => ({ ...doc, lines: doc.lines.filter((l) => !gone.has(l.id)) }))
  return `Deleted lines: ${gone.size}`
}

interface LineEdit { ids: number[]; scope: Scope; style?: string; layer?: number; name?: string; marginL?: number; marginR?: number; marginV?: number; tags?: string }

function changeLines({ items }: { items: LineEdit[] }): string {
  const changed = new Map<number, Line>()
  for (const { ids, scope, style, layer, name, marginL, marginR, marginV, tags } of items) {
    if (style !== undefined) checkStyle(style)
    const prefix = tags === undefined ? null : readPrefix(tags)
    for (const line of ids.flatMap((id) => linesById(id, scope))) {
      const old = changed.get(line.id) ?? line
      const next = {
        ...old, style: style ?? old.style, layer: String(layer ?? old.layer), name: name === undefined ? old.name : oneName(name),
        marginL: String(marginL ?? old.marginL), marginR: String(marginR ?? old.marginR), marginV: String(marginV ?? old.marginV)
      }
      changed.set(line.id, prefix === null ? next : withPrefix(next, prefix))
    }
  }
  editLines(changed.values(), (l) => changed.get(l.id)!)
  return `Changed lines: ${changed.size}`
}

function listStyles(): string {
  const { head, lines } = editor.get().doc
  return getStyles(head).map((s) =>
    `${Object.entries(s).map(([field, value]) => `${field}: ${value}`).join(', ')} | lines: ${lines.filter((l) => l.style === s.name && !l.comment).length}`).join('\n') || 'No styles'
}

function setStyles({ items }: { items: { name: string; basedOn?: string; fields: Record<string, string> }[] }): string {
  editInBackground((doc) => ({ ...doc, head: items.reduce((head, { name, fields, basedOn }) => changeStyle(head, name, fields, basedOn), doc.head) }))
  // Other episodes can use these styles.
  items.forEach(({ name }) => followStyle(name))
  return 'Done'
}

async function findFonts({ query }: { query: string }): Promise<string> {
  const failed = await loadLocalFonts().then(() => false, () => true)
  const { video, local } = fonts.get()
  const list = (title: string, names: string[]): string => {
    const found = names.filter((f) => f.toLowerCase().includes(query.toLowerCase()))
    return `${title}: ${found.slice(0, MAX_LISTED).join(', ') || 'none'}${found.length > MAX_LISTED ? `, and ${found.length - MAX_LISTED} more` : ''}`
  }
  return [list('In the video', video), failed ? 'The fonts of Windows cannot be read now' : list('In Windows', local)].join('\n')
}

function setAnimation({ id, scope, points, fadeIn, fadeOut }: { id: number; scope?: 'row' | 'shape'; points: GivenPoint[]; fadeIn?: number; fadeOut?: number }): string {
  const { head } = editor.get().doc
  const lines = scope === 'shape' ? shapeById(id) : groupById(id).lines
  const layers = layersOf(lines)
  if (!layers) throw new Error('This sign is made of frames or of lines with different times. Call merge_frames first, or write tags with edit_lines.')
  const faded = layers.map((layer) => layer.map((l, i) => {
    const start = i === 0 && fadeIn !== undefined ? withLook(l, head, { fadeIn }) : l
    return i === layer.length - 1 && fadeOut !== undefined ? withLook(start, head, { fadeOut }) : start
  }))
  const next = points.length ? setPoints(faded, head, points) : faded.flat().sort((a, b) => a.start - b.start)
  const nextLayers = layersOf(next)!
  for (const l of nextLayers[0].length > 1 ? next : []) {
    const look = lookOf(l, head)
    if (Math.max(look.fadeIn, look.fadeOut) > l.end - l.start) {
      throw new Error(`The fade (in ${look.fadeIn}, out ${look.fadeOut}) is longer than its part ${l.start}-${l.end}. Give a shorter fade or move the points.`)
    }
  }
  replaceSignInBackground(lines, next, layers.map((old, i) => ({ old, next: nextLayers[i] })))
  const details = scope === 'shape' ? detailsOf(next) : getDetails({ id: next[0].id })
  const isPlaced = points.some((p) => p.x !== undefined || p.y !== undefined)
  return isPlaced && next.some((l) => /\\(org|i?clip)/.test(writeTags(tagsOf(l))))
    ? `${details}\nCheck \\clip and \\org: they move only when the whole sign moves by one step, and a drawn clip never moves. Change them with edit_lines.` : details
}

function mergeSignFrames({ id }: { id: number }): string {
  const { lines } = groupById(id)
  const next = mergeFrames(lines, settings().signs, player.fps)
  if (next.length === lines.length) return 'Nothing to merge: the motion is too complex, or the sign has no frames'
  replaceSignInBackground(lines, next, [{ old: lines, next }])
  return `Lines before: ${lines.length}, now: ${next.length}\n${getDetails({ id: next[0].id })}`
}

function onlyOne(items: LibraryItem[], name: string): LibraryItem | undefined {
  if (items.length > 1) throw new Error(`Several files belong to the fragment "${name}": ${items.map((i) => i.file).join(', ')}. The user must delete the extra ones first.`)
  return items[0]
}

async function fragmentNamed(name: string): Promise<LibraryItem> {
  const item = onlyOne((await refreshLibrary()).filter((i) => i.fragment.name === name), name)
  if (!item) throw new Error(`No fragment "${name}" in the library`)
  return item
}

const listFragments = async (): Promise<string> => (await refreshLibrary()).map(({ fragment: f }) =>
  `${f.name} | lines: ${f.lines.length} | length ${f.duration} | ${f.segment ? `song "${f.segment}"` : 'piece'} | frame ${f.width}x${f.height}`).join('\n') || 'The library is empty'

async function saveFragment({ name, segment, ids, replace }: { name: string; segment?: string; ids?: number[]; replace: boolean }): Promise<string> {
  if ((segment === undefined) === (ids === undefined)) throw new Error('Give either "segment" or "ids"')
  const { doc } = editor.get()
  const place = doc.segments.find((s) => s.name === segment) ?? null
  if (segment !== undefined && !place) throw new Error(`No marked segment "${segment}"`)
  const chosen = new Set(ids?.flatMap((id) => linesById(id, 'row')).map((l) => l.id))
  const fragment = makeFragment(doc, doc.lines.filter((l) => (place ? inSegment(l, place) : chosen.has(l.id))), name.trim(), place)
  // Windows file names ignore case.
  const file = fragmentFile(fragment.name).toLowerCase()
  const old = (await refreshLibrary()).filter((i) => i.fragment.name === fragment.name || i.file.toLowerCase() === file)
  if (old.length && !replace) throw new Error(`The fragment "${fragment.name}" already exists`)
  const replaced = onlyOne(old, fragment.name)
  // The new one first: a failed write must not lose the old one.
  await window.api.saveFragment(fragment, true)
  if (replaced && replaced.file.toLowerCase() !== file) await window.api.deleteFragment(replaced.file)
  await refreshLibrary()
  return `Saved lines: ${fragment.lines.length}`
}

async function addFragment({ name, at }: { name: string; at?: number }): Promise<string> {
  const { path } = project.get()
  if (!path) throw new Error('No episode is open')
  const { fragment } = await fragmentNamed(name)
  if (project.get().path !== path) throw new Error('The user opened another episode')
  const { doc: before } = editor.get()
  const { doc, added, isFitting } = placeFragment(fragment, at)
  editInBackground(() => doc)
  const start = Math.min(...added.map((l) => l.start))
  return [
    `Inserted lines: ${added.length}, from ${start}. Replaced lines: ${before.lines.length + added.length - doc.lines.length}.`,
    !isFitting && `The fragment was made for a frame of ${fragment.width}x${fragment.height}: check the size and place of its signs.`
  ].filter(Boolean).join('\n')
}

async function deleteFragment({ name }: { name: string }): Promise<string> {
  await window.api.deleteFragment((await fragmentNamed(name)).file)
  await refreshLibrary()
  return 'Done'
}

const hasSegment = (doc: Doc, name: string): boolean => doc.segments.some((s) => s.name === name)

export const EDIT_TOOLS: Record<string, (args: any) => string | Promise<string | ToolResult>> = {
  get_frame: getFrame,
  get_colors: getColors,
  read_burned_text: readBurnedText,
  add_shapes: (args: Parameters<typeof addShapes>[0]) => {
    args.items.forEach(({ start, end }) => checkTime(start, end))
    return addShapes(args)
  },
  edit_shapes: editShapes,
  add_background: addBackgroundTo,
  get_details: getDetails,
  set_timing: setTiming,
  shift_rows: shiftRows,
  add_lines: addLines,
  delete_lines: deleteLines,
  edit_lines: changeLines,
  get_styles: listStyles,
  set_styles: setStyles,
  get_fonts: findFonts,
  set_animation: setAnimation,
  merge_frames: mergeSignFrames,
  mark_segment: ({ name, start, end }: { name: string; start: number; end: number }) => {
    checkTime(start, end)
    markSegment(name, { start, end })
    return 'Done'
  },
  unmark_segment: ({ name }: { name: string }) => {
    if (!hasSegment(editor.get().doc, name)) throw new Error(`No marked segment "${name}"`)
    removeSegment(name)
    return 'Done'
  },
  list_fragments: listFragments,
  save_fragment: saveFragment,
  insert_fragment: addFragment,
  delete_fragment: deleteFragment
}
