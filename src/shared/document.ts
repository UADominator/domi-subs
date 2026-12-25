import { fromPlain, splitPrefix, toPlain, withoutBrokenTags } from './tags'
import { formatTime, parseTime } from './time'

/** '' = no translation yet, ai = written by Claude, doubt = needs attention, ok = approved. */
export const STATUSES = ['', 'ai', 'doubt', 'ok'] as const
export type Status = (typeof STATUSES)[number]

export interface Line {
  id: number
  comment: boolean
  start: number
  end: number
  layer: string
  style: string
  name: string
  marginL: string
  marginR: string
  marginV: string
  effect: string
  /** The translation. Empty while there is none. */
  text: string
  /** null = the line has no original. */
  orig: string | null
  status: Status
}

/** A named part of the episode, for example the opening. */
export interface Segment { name: string; start: number; end: number }

export interface Doc {
  /** Everything up to and including the Format line of [Events], verbatim. */
  head: string
  /** Sections after [Events], verbatim. */
  tail: string
  lines: Line[]
  segments: Segment[]
  /** The track that the user started from. Without it: the source track of the video. */
  track?: string
}

const EVENT_FORMAT = 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'

/** Without it, libass takes BT.601 and changes the colours on an HD video. */
export type Matrix = 'TV.601' | 'TV.709'

const SCRIPT_INFO = `[Script Info]
ScriptType: v4.00+
WrapStyle: 0
PlayResX: 1920
PlayResY: 1080
ScaledBorderAndShadow: yes
`

const EMPTY_HEAD = `${SCRIPT_INFO}
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,63,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,2,180,180,60,1

[Events]
${EVENT_FORMAT}`

let lastId = 0
export const newId = (): number => ++lastId

/** For the next opening: Claude remembers the ids. The start times show that the lines are the same. */
export interface LineIds { last: number; lines: [id: number, start: string][] }
export const idsOf = (doc: Doc): LineIds => ({ last: lastId, lines: doc.lines.map((l) => [l.id, formatTime(l.start)]) })

/** null when the ids belong to other lines. */
export function withIds(doc: Doc, ids: LineIds | undefined): Doc | null {
  if (ids?.lines.length !== doc.lines.length || doc.lines.some((l, i) => formatTime(l.start) !== ids.lines[i][1])) return null
  lastId = Math.max(lastId, ids.last)
  return { ...doc, lines: doc.lines.map((l, i) => ({ ...l, id: ids.lines[i][0] })) }
}

export const emptyDoc = (): Doc => ({ head: EMPTY_HEAD, tail: '', lines: [], segments: [] })

/** Only for a head that this editor made: the colours of other files can already allow for BT.601. */
export const withMatrix = (doc: Doc, matrix: Matrix): Doc =>
  doc.head.startsWith(`${SCRIPT_INFO}\n`) ? { ...doc, head: `${SCRIPT_INFO}YCbCr Matrix: ${matrix}${doc.head.slice(SCRIPT_INFO.length - 1)}` } : doc

/** TV = limited range, PC = full range. */
export type FileMatrix = `${'TV' | 'PC'}.${'601' | '709' | '240M' | 'FCC'}`

/** The one that ffmpeg takes for the colours of this file: BT.601 for an unknown value. null = the one of the video. */
export function matrixIn(head: string): FileMatrix | null {
  const value = /^YCbCr Matrix:(.*)$/im.exec(head)?.[1].trim().toUpperCase() ?? 'TV.601'
  if (value === 'NONE') return null
  return /^(TV|PC)\.(601|709|240M|FCC)$/.test(value) ? value as FileMatrix : 'TV.601'
}

export const newLine = (patch: Partial<Line>): Line => ({
  comment: false, start: 0, end: 0, layer: '0', style: 'Default', name: '', marginL: '0', marginR: '0', marginV: '0',
  effect: '', text: '', orig: null, status: '', ...patch, id: newId()
})

export const formatFields = (row: string): string[] =>
  row.slice(row.indexOf(':') + 1).split(',').map((f) => f.trim().toLowerCase())

const isSection = (row: string): boolean => /^\s*\[[^\]]+\]\s*$/.test(row)
const isFormat = (row: string): boolean => /^format\s*:/i.test(row)

function readEvent(row: string, fields: string[]): Line | null {
  const m = /^(Dialogue|Comment)\s*:\s?(.*)$/is.exec(row)
  if (!m) return null
  const parts = m[2].split(',')
  const values = Object.fromEntries(fields.map((f, i) =>
    [f, i === fields.length - 1 ? parts.slice(i).join(',') : (parts[i] ?? '').trim()]))
  const start = parseTime(values.start ?? '')
  const end = parseTime(values.end ?? '')
  if (Number.isNaN(start) || Number.isNaN(end)) throw new Error(`Неправильний час у рядку: ${row.slice(0, 60)}`)
  return newLine({
    comment: m[1].toLowerCase() === 'comment', start, end,
    layer: values.layer || '0', style: values.style, name: values.name ?? values.actor ?? '', effect: values.effect ?? '',
    marginL: values.marginl || '0', marginR: values.marginr || '0', marginV: values.marginv || '0', text: values.text ?? ''
  })
}

/**
 * The working file is a normal .ass. The original is a Comment line with the effect "orig" or "orig:<status>"
 * right above its Dialogue. ":new" at the end means that there is no translation yet. A line without an original has
 * the effect "status:<status>" there. A segment is a Comment with the effect "segment".
 */
export function parseAss(input: string): Doc {
  const rows = input.replace(/^\uFEFF/, '').split(/\r?\n/)
  const events = rows.findIndex((r) => /^\s*\[events\]\s*$/i.test(r))
  if (events < 0) throw new Error('У файлі немає розділу [Events]')
  const next = rows.findIndex((r, i) => i > events && isSection(r))
  const stop = next < 0 ? rows.length : next
  const format = rows.findIndex((r, i) => i > events && i < stop && isFormat(r))
  const head = format < 0 ? [...rows.slice(0, events + 1), EVENT_FORMAT] : rows.slice(0, format + 1)
  const fields = formatFields(head.at(-1)!)

  const doc: Doc = { head: head.join('\n'), tail: rows.slice(stop).join('\n').trimEnd(), lines: [], segments: [] }
  let original: { text: string | null; status: Status; isNew: boolean } | null = null
  for (const row of rows.slice((format < 0 ? events : format) + 1, stop)) {
    const line = readEvent(row, fields)
    if (!line) continue
    const mark = line.comment ? /^(?:(orig)(?::(\w+)(:new)?)?|status:(ai|doubt|ok))$/.exec(line.effect) : null
    if (line.comment && line.effect === 'segment') {
      doc.segments.push({ name: line.text, start: line.start, end: line.end })
    } else if (mark) {
      original = { text: mark[1] ? line.text : null, status: STATUSES.find((s) => s === (mark[2] ?? mark[4])) ?? '', isNew: !!mark[3] }
    } else {
      if (original) {
        line.orig = original.text
        line.status = original.status
        // An untranslated line is saved with its original: any player shows something.
        if (original.isNew || (!original.status && original.text === line.text)) line.text = ''
      }
      original = null
      doc.lines.push(line)
    }
  }
  return doc
}

export const shownText = (l: Line): string => l.text || l.orig || ''

/** clean = for viewers: without originals, statuses and segments. */
export function serializeAss(doc: Doc, clean = false): string {
  const fields = formatFields(doc.head.slice(doc.head.lastIndexOf('\n') + 1))
  const row = (l: Line): string => {
    const values: Record<string, string> = {
      layer: l.layer, start: formatTime(l.start), end: formatTime(l.end), style: l.style, name: l.name, actor: l.name,
      marginl: l.marginL, marginr: l.marginR, marginv: l.marginV, effect: l.effect,
      // The field with the tags can hold real line breaks.
      text: shownText(l).replace(/\r?\n/g, '\\N')
    }
    return `${l.comment ? 'Comment' : 'Dialogue'}: ${fields.map((f) => values[f] ?? '').join(',')}`
  }
  const comment = (l: Line, effect: string, text: string): string => row({ ...l, comment: true, effect, text })

  const segments = clean ? [] : doc.segments.map((s) => comment(newLine({ start: s.start, end: s.end }), 'segment', s.name))
  const mark = (l: Line): string[] => {
    if (l.orig === null) return l.status ? [comment(l, `status:${l.status}`, '')] : []
    return [comment(l, l.status ? `orig:${l.status}${l.text ? '' : ':new'}` : 'orig', l.orig)]
  }
  const lines = doc.lines.flatMap((l) => (clean ? [row(l)] : [...mark(l), row(l)]))
  const tail = doc.tail ? ['', doc.tail] : []
  return `\uFEFF${[doc.head, ...segments, ...lines, ...tail].join('\n').replace(/\n/g, '\r\n')}\r\n`
}

/** original = the text to translate from, where a line has one. */
export const subtitlesFor = (doc: Doc, original: boolean): string =>
  serializeAss(original ? { ...doc, lines: doc.lines.map((l) => ({ ...l, text: l.orig ?? l.text })) } : doc, true)

/** Turns plain subtitles into a document that waits for a translation. */
export const asOriginal = (doc: Doc): Doc => ({
  ...doc, lines: doc.lines.map((l) => (l.comment || l.orig !== null ? l : { ...l, orig: l.text, text: '' }))
})

const reference = (l: Line): string => l.orig ?? l.text

export const plainText = (l: Line): string => (l.text ? toPlain(l.text, reference(l)) : '')
export const plainOriginal = (l: Line): string => (l.orig === null ? '' : toPlain(l.orig, l.orig))

/** Keeps the formatting of this very line. */
export function withPlainText(l: Line, plain: string): Line {
  const [prefix] = splitPrefix(shownText(l), reference(l))
  // Without an original, only the text has the tags.
  if (!plain) return { ...l, text: l.orig === null ? prefix : '', status: '' }
  return { ...l, text: fromPlain(l.orig === null ? withoutBrokenTags(plain) : plain, reference(l), prefix) }
}

export const byTime = (a: { start: number }, b: { start: number }): number => a.start - b.start

/** Before the first later line. The order of the other lines does not change. */
export function insertLines(lines: Line[], added: Line[]): Line[] {
  if (!added.length) return lines
  const found = lines.findIndex((l) => l.start >= added[0].start)
  const at = found < 0 ? lines.length : found
  return [...lines.slice(0, at), ...added, ...lines.slice(at)]
}
