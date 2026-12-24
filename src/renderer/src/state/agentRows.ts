import type { Line } from '../../../shared/document'
import type { Group } from '../../../shared/signs'
import { isDrawing } from '../../../shared/tags'
import { editor, groupOf, groups } from './editor'

/** Always grouped, without comments. */
export interface Row { group: Group; line: Line; number: number }

export function rows(): Row[] {
  const number = new Map(editor.get().doc.lines.map((l, i) => [l.id, i + 1]))
  return groups().filter((g) => !g.lines[0].comment)
    .map((group) => ({ group, line: group.lines[0], number: number.get(group.lines[0].id)! }))
}
export const isArt = (l: Line): boolean => isDrawing(l.orig ?? l.text)
export const oneRow = (text: string): string => text.replace(/\n/g, '\\N')

/** The id can be of any line of the group. */
export function groupById(id: number): Group {
  const group = groupOf(id)
  if (!group || group.lines[0].comment) throw new Error(`id ${id}: no such line`)
  return group
}

export type Scope = 'row' | 'line'
export const linesById = (id: number, scope: Scope): Line[] => {
  const { lines } = groupById(id)
  return scope === 'row' ? lines : lines.filter((l) => l.id === id)
}
