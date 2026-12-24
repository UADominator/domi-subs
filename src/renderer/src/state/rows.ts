import { findIssues, type Issue } from '../../../shared/checks'
import type { Line } from '../../../shared/document'
import { isDrawing } from '../../../shared/tags'
import { editor, groupOf, groups } from './editor'
import { layout } from './layout'
import { project } from './project'
import { settings } from './settings'
import { createStore } from './store'

export type Filter = 'all' | 'new' | 'review' | 'issues'

export const view = createStore<{ filter: Filter; query: string; expanded: Set<number> }>({ filter: 'all', query: '', expanded: new Set() })

/** A single line, or a whole group. */
export interface Row { lines: Line[]; number: number; /** A line of an expanded group. */ inner: boolean }

let issueCache = new WeakMap<Line, Issue[]>()
let issueDeps: unknown[] = []
export function issuesOf(line: Line): Issue[] {
  const { terms, dictionary } = project.get()
  const { maxCharsPerSecond } = settings().checks
  const deps = [terms, dictionary, maxCharsPerSecond]
  if (deps.some((d, i) => d !== issueDeps[i])) {
    issueCache = new WeakMap()
    issueDeps = deps
  }
  let issues = issueCache.get(line)
  if (!issues) {
    const isSign = (groupOf(line.id)?.lines.length ?? 1) > 1
    issues = findIssues(line, { terms, maxCharsPerSecond, isBadWord: window.api.isBadWord }, isSign)
    issueCache.set(line, issues)
  }
  return issues
}

const FILTERS: Record<Filter, (l: Line) => boolean> = {
  all: () => true,
  new: (l) => !l.text,
  review: (l) => l.status === 'ai' || l.status === 'doubt',
  issues: (l) => issuesOf(l).length > 0
}
const isWork = (l: Line): boolean => !l.comment && !isDrawing(l.orig ?? l.text)

function allRows(): Row[] {
  const { doc } = editor.get()
  const number = new Map(doc.lines.map((l, i) => [l.id, i + 1]))
  if (!layout.get().grouped) return doc.lines.map((l) => ({ lines: [l], number: number.get(l.id)!, inner: false }))
  return groups().map((g) => ({ lines: g.lines, number: number.get(g.lines[0].id)!, inner: false }))
}

const passes = (row: Row, filter: Filter): boolean => filter === 'all' || row.lines.some((l) => isWork(l) && FILTERS[filter](l))

export function countRows(): Record<Filter, number> {
  const rows = allRows()
  const count = (f: Filter): number => rows.filter((r) => passes(r, f)).length
  return { all: rows.length, new: count('new'), review: count('review'), issues: count('issues') }
}

export function rows(): Row[] {
  const { filter, query, expanded } = view.get()
  const wanted = query.toLowerCase()
  const found = (r: Row): boolean => !wanted || r.lines.some((l) => `${l.orig ?? ''}\n${l.text}\n${l.style}`.toLowerCase().includes(wanted))
  const { doc } = editor.get()
  return allRows().filter((r) => passes(r, filter) && found(r)).flatMap((r) =>
    r.lines.length > 1 && expanded.has(r.lines[0].id)
      ? [r, ...r.lines.map((l) => ({ lines: [l], number: doc.lines.indexOf(l) + 1, inner: true }))]
      : [r])
}

export function toggleExpanded(row: Row): void {
  const expanded = new Set(view.get().expanded)
  if (!expanded.delete(row.lines[0].id)) expanded.add(row.lines[0].id)
  view.set({ expanded })
}

const isCurrent = (r: Row): boolean => {
  const { active, selected } = editor.get()
  return r.lines.some((l) => l.id === active) && (r.lines.length > 1) === (selected.size > 1)
}
export const currentIndex = (list: Row[]): number => {
  const exact = list.findIndex(isCurrent)
  return exact >= 0 ? exact : list.findIndex((r) => r.lines.some((l) => l.id === editor.get().active))
}
