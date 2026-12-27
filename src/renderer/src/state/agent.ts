import type { ToolResult } from '../../../shared/api'
import { type Line, plainOriginal, plainText, withPlainText } from '../../../shared/document'
import type { Term } from '../../../shared/glossary'
import { playRes } from '../../../shared/styles'
import { keepsInnerTags } from '../../../shared/tags'
import { formatTime } from '../../../shared/time'
import { textAt } from '../../../shared/tracks'
import { EDIT_TOOLS } from './agentEdit'
import { SPEECH_TOOLS } from './agentSpeech'
import { isArt, oneRow, type Row, rows } from './agentRows'
import { editLines, editor } from './editor'
import { player } from './player'
import { project, setTerms } from './project'
import { issuesOf } from './rows'
import { readyModels, refreshModels } from './speech'

/** Tools for Claude. The descriptions are in src/main/claude.ts. */

const MAX_ROWS = 150
const NO_ROWS = 'No rows'

const isUntranslated = ({ group }: Row): boolean => group.lines.some((l) => !l.text && !isArt(l))

function describe(list: Row[]): string {
  const { tracks, shown } = project.get()
  const references = tracks.filter((t) => shown.includes(t.id))
  const seen = new Map<string, number>()
  return list.map((row) => {
    const { group, line, number } = row
    const head = [`id ${line.id}`, `No ${number}`, `${formatTime(group.start)}-${formatTime(group.end)}`, line.style, line.name,
      line.status || 'untranslated', group.lines.length > 1 && `x${group.lines.length}`].filter(Boolean).join(' | ')
    if (isArt(line)) return `${head} | drawing, skip`
    const original = plainOriginal(line)
    const first = seen.get(original)
    if (line.orig !== null && first !== undefined && !line.text) return `${head} | same as id ${first}`
    if (first === undefined) seen.set(original, line.id)
    return [
      head,
      line.orig !== null && `  orig: ${oneRow(original)}`,
      ...references.map((t) => { const text = textAt(t, line); return text && `  ref ${t.label}: ${text}` }),
      line.text && `  uk: ${oneRow(plainText(line))}`
    ].filter(Boolean).join('\n')
  }).join('\n') || NO_ROWS
}

function setTranslations(items: { id: number; text: string; status: 'ai' | 'doubt' }[]): string {
  const all = rows()
  const rowOf = new Map(all.flatMap((r) => r.group.lines.map((l) => [l.id, r])))
  const changed = new Map<Line, Line>()
  const errors: string[] = []
  let copies = 0
  for (const item of items) {
    const row = rowOf.get(item.id)
    // An empty text clears the row.
    const text = item.text.trim() && item.text.replace(/\\N/g, '\n')
    if (!row) { errors.push(`id ${item.id}: no such line`); continue }
    if (isArt(row.line)) { errors.push(`id ${item.id}: this is a drawing`); continue }
    const write = (l: Line): void => { changed.set(l, { ...withPlainText(l, text), status: text ? item.status : '' }) }
    const fits = (l: Line): boolean => !text || l.orig === null || keepsInnerTags(text, l.orig)
    if (!fits(row.line)) { errors.push(`id ${item.id}: placeholders do not match the original: ${plainOriginal(row.line)}`); continue }
    row.group.lines.filter(fits).forEach(write)
    if (!text || row.line.orig === null) continue
    for (const other of all) {
      if (other === row || other.line.text || changed.has(other.line) || plainOriginal(other.line) !== plainOriginal(row.line)) continue
      other.group.lines.filter(fits).forEach(write)
      copies++
    }
  }
  editLines(changed.keys(), (l) => changed.get(l) ?? l)
  return [`Written rows: ${items.length - errors.length}. Copied to identical rows: ${copies}.`, ...errors].join('\n')
}

function addTerms(items: (Omit<Term, 'note'> & { note?: string })[]): string {
  if (!project.get().video) throw new Error('No video is open, so there is no glossary')
  const terms = [...project.get().terms]
  for (const item of items) {
    const at = terms.findIndex((t) => t.en.toLowerCase() === item.en.toLowerCase())
    const term = { ...item, note: item.note ?? terms[at]?.note ?? '' }
    if (at < 0) terms.push(term)
    else terms[at] = term
  }
  setTerms(terms)
  return 'Done'
}

async function getState(): Promise<string> {
  await refreshModels()
  const { doc, selected } = editor.get()
  const all = rows()
  const { width, height } = playRes(doc.head)
  return [
    `File: ${project.get().video?.path ?? project.get().path ?? 'none'}`,
    `Rows: numbers 1-${doc.lines.length}, untranslated: ${all.filter(isUntranslated).length}`,
    `Script frame: ${width}x${height}, ${Math.round(player.fps * 1000) / 1000} frames per second`,
    `Segments: ${doc.segments.map((s) => `${s.name} ${formatTime(s.start)}-${formatTime(s.end)}`).join('; ') || 'none'}`,
    `Speech models: ${readyModels()}`,
    `Selected rows: ${all.filter((r) => r.group.lines.some((l) => selected.has(l.id))).map((r) => r.number).join(', ') || 'none'}`
  ].join('\n')
}

function getLines({ from, to, only }: { from: number; to: number; only: 'all' | 'untranslated' | 'doubt' }): string {
  const found = rows().filter((r) => r.number >= from && r.number <= to &&
    (only === 'all' || (only === 'doubt' ? r.line.status === 'doubt' : isUntranslated(r))))
  const next = found[MAX_ROWS]
  return describe(found.slice(0, MAX_ROWS)) + (next ? `\nMore rows follow from No ${next.number}` : '')
}

const TOOLS: Record<string, (args: any) => string | Promise<string | ToolResult>> = {
  ...EDIT_TOOLS,
  ...SPEECH_TOOLS,
  get_state: getState,
  get_lines: getLines,
  search_lines: ({ query }: { query: string }) => describe(rows()
    .filter((r) => `${r.line.orig ?? ''}\n${r.line.text}`.toLowerCase().includes(query.toLowerCase())).slice(0, MAX_ROWS)),
  set_translations: ({ items }) => setTranslations(items),
  get_glossary: () => project.get().terms
    .map((t) => `${t.en} = ${t.uk} (stem: ${t.stem})${t.note ? ` // ${t.note}` : ''}`).join('\n') || 'The glossary is empty',
  set_terms: ({ items }) => addTerms(items),
  get_issues: () => rows().flatMap(({ line, number }) => {
    const issues = issuesOf(line)
    return issues.length ? [`id ${line.id} | No ${number} | ${issues.map((i) => i.text).join('; ')}`] : []
  }).join('\n') || 'No problems found'
}

export async function callTool(name: string, args: unknown): Promise<ToolResult> {
  const tool = TOOLS[name]
  if (!tool) throw new Error(`Unknown tool ${name}`)
  const result = await tool(args)
  return typeof result === 'string' ? { text: result } : result
}
