import { z } from 'zod'
import { byTime, type Doc, insertLines, type Line, newLine, STATUSES } from './document'
import { inSegment, setSegment } from './segments'
import { addStyleRows, playRes, styleRows } from './styles'
import { formatTime } from './time'

/**
 * A reusable piece of subtitles (*.subfrag, JSON). Times count from the start of the piece.
 * "segment" is set when the piece is a whole song, so that it can find its place.
 */
export const FRAGMENT_EXT = '.subfrag'

/** Windows does not allow some characters in names. */
export const fragmentFile = (name: string): string =>
  name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/[. ]+$/, '').trim() + FRAGMENT_EXT

const schema = z.object({
  format: z.literal('domi-subs-fragment'),
  version: z.literal(1),
  name: z.string(),
  segment: z.string().nullable(),
  /** Start time in the source episode. */
  at: z.number(),
  duration: z.number(),
  width: z.number(),
  height: z.number(),
  styles: z.array(z.string()),
  lines: z.array(z.object({
    comment: z.boolean(), start: z.number(), end: z.number(), layer: z.string(), style: z.string(), name: z.string(),
    marginL: z.string(), marginR: z.string(), marginV: z.string(), effect: z.string(), text: z.string(),
    orig: z.string().nullable(), status: z.enum(STATUSES)
  })).min(1)
})
export type Fragment = z.infer<typeof schema>

export function makeFragment(doc: Doc, lines: Line[], name: string, segment: Doc['segments'][number] | null): Fragment {
  if (!lines.length) throw new Error('Немає рядків, які можна зберегти')
  const start = segment?.start ?? Math.min(...lines.map((l) => l.start))
  const end = segment?.end ?? Math.max(...lines.map((l) => l.end))
  return {
    format: 'domi-subs-fragment', version: 1, name, segment: segment?.name ?? null, at: start, duration: end - start, ...playRes(doc.head),
    styles: styleRows(doc.head, new Set(lines.map((l) => l.style))),
    lines: lines.map(({ id: _, ...l }) => ({ ...l, start: l.start - start, end: l.end - start }))
  }
}

export function parseFragment(text: string): Fragment {
  let json: unknown
  try { json = JSON.parse(text) } catch { throw new Error('Файл фрагмента пошкоджено') }
  const result = schema.safeParse(json)
  if (!result.success) throw new Error('Файл не є фрагментом, або його версія не підтримується')
  return result.data
}

/** Signs from another frame size do not fit. */
export function fitsFrame(doc: Doc, f: Fragment): boolean {
  const { width, height } = playRes(doc.head)
  return f.width === width && f.height === height
}

/** A song replaces the lines of its mark, or without a mark the lines at its place. Any other piece is added. */
export function insertFragment(doc: Doc, f: Fragment, at: number, replaces = f.segment !== null): { doc: Doc; added: Line[] } {
  const added = f.lines.map((l) => newLine({ ...l, start: l.start + at, end: l.end + at })).sort(byTime)
  const place = { start: at, end: at + f.duration }
  const marked = doc.segments.find((s) => s.name === f.segment)
  const kept = replaces ? doc.lines.filter((l) => !inSegment(l, marked ?? place)) : doc.lines
  const next = { ...doc, head: addStyleRows(doc.head, f.styles), lines: insertLines(kept, added) }
  // The mark stops before a line that stays, else the next insert would delete that line.
  const stays = replaces ? Math.min(...kept.filter((l) => inSegment(l, place)).map((l) => l.start)) : Infinity
  if (added.some((l) => l.start >= stays)) {
    throw new Error(`Пісня довша за позначку «${f.segment}» і накладається на рядок після неї (${formatTime(stays)}). Подовжте позначку, щоб замінити й цей рядок, або приберіть її, щоб лише додати пісню`)
  }
  const end = Math.min(place.end, stays)
  return { added, doc: f.segment && (replaces || !marked) ? setSegment(next, { name: f.segment, start: at, end }) : next }
}
