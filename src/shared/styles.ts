import { formatFields } from './document'

export type Style = Record<string, string>

const isStyle = (row: string): boolean => /^style\s*:/i.test(row)
const valuesOf = (row: string): string[] => row.slice(row.indexOf(':') + 1).split(',').map((s) => s.trim())

function fieldsOf(head: string): string[] {
  const rows = head.split('\n')
  const section = rows.findIndex((r) => /^\s*\[v4\+? styles\+?\]/i.test(r))
  const format = section < 0 ? undefined : rows.slice(section).find((r) => /^format\s*:/i.test(r))
  return format ? formatFields(format) : []
}

const readStyle = (row: string, fields: string[]): Style => {
  const values = valuesOf(row)
  return Object.fromEntries(fields.map((f, i) => [f, values[i] ?? '']))
}

/** Field names are in lower case, for example "fontname". */
export function getStyles(head: string): Style[] {
  const fields = fieldsOf(head)
  return head.split('\n').filter(isStyle).map((r) => readStyle(r, fields))
}

export function setStyle(head: string, name: string, patch: Style): string {
  const fields = fieldsOf(head)
  return head.split('\n').map((row) => {
    if (!isStyle(row)) return row
    const style = readStyle(row, fields)
    if (style.name !== name) return row
    return `Style: ${fields.map((f) => (patch[f] ?? style[f]).replace(/,/g, '')).join(',')}`
  }).join('\n')
}

/** Verbatim. */
export function styleRows(head: string, names: Set<string>): string[] {
  const fields = fieldsOf(head)
  return head.split('\n').filter((r) => isStyle(r) && names.has(readStyle(r, fields).name))
}

/** Skips names that are already in the file. */
export function addStyleRows(head: string, added: string[]): string {
  const fields = fieldsOf(head)
  const have = new Set(getStyles(head).map((s) => s.name))
  const fresh = added.filter((r) => !have.has(readStyle(r, fields).name))
  const rows = head.split('\n')
  const last = rows.findLastIndex(isStyle)
  if (last < 0 || !fresh.length) return head
  return [...rows.slice(0, last + 1), ...fresh, ...rows.slice(last + 1)].join('\n')
}

export function playRes(head: string): { width: number; height: number } {
  const read = (key: string, fallback: number): number =>
    Number(new RegExp(`^${key}\\s*:\\s*(\\d+)`, 'im').exec(head)?.[1]) || fallback
  return { width: read('PlayResX', 1920), height: read('PlayResY', 1080) }
}
