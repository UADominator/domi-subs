import { byTime, type Doc, type Line, type Segment } from './document'
import type { Settings } from './settings'

export interface Chapter { title: string; start: number; end: number }

export const inSegment = (l: Line, s: { start: number; end: number }): boolean => l.start >= s.start && l.start < s.end

export const setSegment = (doc: Doc, segment: Segment): Doc => ({
  ...doc, segments: [...doc.segments.filter((s) => s.name !== segment.name), segment].sort(byTime)
})

/** By chapter name. Without names: a chapter of the usual song length, first half = first name. */
export function segmentsFromChapters(chapters: Chapter[], cfg: Settings['segments']): Segment[] {
  const make = (name: string, c?: Chapter): Segment[] =>
    c ? [{ name, start: Math.round(c.start), end: Math.round(c.end) }] : []
  const names = Object.entries(cfg.names)
  const named = names.flatMap(([name, pattern]) =>
    make(name, chapters.find((c) => new RegExp(pattern, 'i').test(c.title))))
  if (named.length) return named

  const isSong = (c: Chapter): boolean =>
    Math.abs(c.end - c.start - cfg.songSeconds * 1000) <= cfg.songToleranceSeconds * 1000
  const middle = (chapters.at(-1)?.end ?? 0) / 2
  const songs = chapters.filter(isSong)
  return [
    ...make(names[0]?.[0] ?? '', songs.find((c) => c.start < middle)),
    ...make(names[1]?.[0] ?? '', songs.findLast((c) => c.start >= middle))
  ].filter((s) => s.name)
}
