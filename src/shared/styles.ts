import { type Doc, formatFields } from './document'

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

/** Missing fields come from the first style of the file. */
export function addStyle(head: string, style: Style): string {
  const fields = fieldsOf(head)
  const row = (s: Style): string => `Style: ${fields.map((f) => (s[f] ?? '').replace(/,/g, '')).join(',')}`
  return addStyleRows(head, [row({ ...getStyles(head)[0], ...style })])
}

/** Also in the lines and in the {\\rName} tags. */
export function renameStyle(doc: Doc, from: string, to: string): Doc {
  const inTags = (text: string): string => text.replace(/\\r([^\\}]+)/g, (tag, name: string) => (name === from ? `\\r${to}` : tag))
  return {
    ...doc, head: setStyle(doc.head, from, { name: to }),
    lines: doc.lines.map((l) => ({ ...l, style: l.style === from ? to : l.style, text: inTags(l.text), orig: l.orig === null ? null : inTags(l.orig) }))
  }
}

/** The first free one: "Name", "Name 2", "Name 3". */
export function freeName(name: string, taken: string[]): string {
  let next = name
  for (let i = 2; taken.includes(next); i++) next = `${name} ${i}`
  return next
}

/** Kept for other episodes. The sizes are for a frame of this height. */
export interface SavedStyle { /** The folder of the series. */ folder: string; height: number; style: Style }

const SIZES = ['fontsize', 'outline', 'shadow', 'spacing', 'marginl', 'marginr', 'marginv']

/** Fits the sizes to the frame. Replaces a style with the same name. */
export function applySaved(head: string, { style, height }: SavedStyle): string {
  const scale = playRes(head).height / height
  const fitted = Object.fromEntries(Object.entries(style).map(([f, v]) =>
    [f, SIZES.includes(f) && scale !== 1 && Number(v) ? String(Math.round(Number(v) * scale * 100) / 100) : v]))
  return getStyles(head).some((s) => s.name === style.name) ? setStyle(head, style.name, fitted) : addStyle(head, fitted)
}

/** "&HAABBGGRR" or a decimal number. */
const colorNumber = (color: string): number => (/^&H/i.test(color) ? parseInt(color.slice(2), 16) : Number(color)) >>> 0
const hex = (n: number, length: number): string => n.toString(16).toUpperCase().padStart(length, '0')
const swap = (n: number): number => ((n & 0xff) << 16) | (n & 0xff00) | ((n >> 16) & 0xff)

/** "#rrggbb", without the transparency. */
export const toHex = (color: string): string => `#${hex(swap(colorNumber(color)), 6)}`
/** 1 = solid. In .ass, 0 is solid. */
export const opacityOf = (color: string): number => 1 - (colorNumber(color) >>> 24) / 255
/** Keeps the transparency. */
export const withHex = (color: string, value: string): string =>
  `&H${hex(colorNumber(color) >>> 24, 2)}${hex(swap(parseInt(value.slice(1), 16)), 6)}`

const COLOR_FIELD = /colou?r$/
const TEXT_FIELDS = ['name', 'fontname']

/** Changes the style, or adds it as a copy of "basedOn". A "#rrggbb" colour keeps the transparency. */
export function changeStyle(head: string, name: string, fields: Style, basedOn?: string): string {
  const styles = getStyles(head)
  const isNew = !styles.some((s) => s.name === name)
  if (!styles.length) throw new Error('The file has no styles')
  if (!name.trim() || name !== name.trim() || /[,\\{}\r\n]/.test(name)) throw new Error(`"${name}" cannot be a style name`)
  if (!isNew && basedOn !== undefined) throw new Error(`The style "${name}" already exists`)
  const base = styles.find((s) => s.name === (isNew ? basedOn ?? styles[0].name : name))
  if (!base) throw new Error(`No style "${basedOn}"`)
  const patch: Style = {}
  for (const [key, value] of Object.entries(fields)) {
    const field = key.toLowerCase()
    if (field === 'name' || base[field] === undefined) throw new Error(`No field "${key}". Fields: ${Object.keys(base).join(', ')}`)
    const isColor = COLOR_FIELD.test(field)
    const isValid = isColor ? /^(#[\da-f]{6}|&H[\da-f]{1,8}&?)$/i.test(value)
      : field === 'alignment' ? /^[1-9]$/.test(value)
      : TEXT_FIELDS.includes(field) ? !!value.trim() && !/[,\r\n]/.test(value) : /^-?\d+(\.\d+)?$/.test(value)
    if (!isValid) throw new Error(`Wrong value of ${key}: "${value}"`)
    patch[field] = isColor && value.startsWith('#') ? withHex(base[field], value) : value
  }
  return isNew ? addStyle(head, { ...base, ...patch, name }) : setStyle(head, name, patch)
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
