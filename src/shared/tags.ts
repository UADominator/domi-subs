const BLOCK = /\{[^}]*\}/g

export const isDrawing = (text: string): boolean => /\{[^}]*\\p[1-9][^}]*\}/.test(text)

/** The text as the viewer reads it, in one row. */
export const visible = (text: string): string =>
  text.replace(BLOCK, '').replace(/\\[Nnh]/g, ' ').replace(/\s+/g, ' ').trim()

const leadingCount = (text: string): number => (/^(\{[^}]*\})*/.exec(text)![0].match(BLOCK) ?? []).length

/**
 * prefix = the tags before the first letter. "reference" is the original line: a translation may move
 * an inner tag to the front, and that tag must not join the prefix.
 */
export function splitPrefix(text: string, reference = text): [prefix: string, body: string] {
  const prefix = new RegExp(`^(\\{[^}]*\\}){0,${leadingCount(reference)}}`).exec(text)![0]
  return [prefix, text.slice(prefix.length)]
}

const innerBlocks = (reference: string): string[] => splitPrefix(reference)[1].match(BLOCK) ?? []

/** Editable form: no leading tags, inner tags as {1}, {2}..., real line breaks. */
export function toPlain(text: string, reference: string): string {
  const blocks = innerBlocks(reference)
  const used = new Set<number>()
  return splitPrefix(text, reference)[1].replace(BLOCK, (block) => {
    const free = blocks.findIndex((b, i) => b === block && !used.has(i))
    const at = free >= 0 ? free : blocks.indexOf(block)
    if (at < 0) return block
    used.add(at)
    return `{${at + 1}}`
  }).replace(/\\N/g, '\n')
}

export function fromPlain(plain: string, reference: string, prefix: string): string {
  const blocks = innerBlocks(reference)
  return prefix + plain.replace(/\r?\n/g, '\\N').replace(/\{(\d+)\}/g, (raw, n) => blocks[Number(n) - 1] ?? raw)
}

/** For a copy to another line: drops the placeholders that it does not have. */
export function knownPlaceholders(plain: string, reference: string): string {
  const { length } = innerBlocks(reference)
  return plain.replace(/\{(\d+)\}/g, (raw, n) => (Number(n) >= 1 && Number(n) <= length ? raw : ''))
}

/** Drops placeholders without an end, and a "{" that would hide the text up to the next tag. */
export const withoutBrokenTags = (plain: string): string => plain.replace(/\{(?:\d+(?![\d}])|(?=[^}]*\{))/g, '')

/** Every inner tag of the original exactly once. */
export function keepsInnerTags(plain: string, reference: string): boolean {
  const found = (plain.match(BLOCK) ?? []).sort()
  const expected = innerBlocks(reference).map((_, i) => `{${i + 1}}`).sort()
  return found.join() === expected.join()
}

/** Skips tags and line breaks. */
export const mapText = (text: string, change: (part: string) => string): string =>
  text.split(/(\{[^}]*\}|\\[Nnh])/).map((part, i) => (i % 2 ? part : change(part))).join('')

export interface Tag { name: string; value: string }

// A longer name goes before its own beginning.
const NAME = /^(pos|move|org|fade|fad|iclip|clip|t(?=\()|fscx|fscy|fsp|fs|frx|fry|frz|fr|fn|fax|fay|xbord|ybord|bord|xshad|yshad|shad|blur|be|alpha|[1-4]a|[1-4]c|c|an|a|b|i|u|s|kf|ko|k|K|pbo|p|q|r)/

/** Commas and tags inside parentheses stay in the value. */
export function readTags(prefix: string): Tag[] {
  const source = prefix.replace(/[{}]/g, '')
  const tags: Tag[] = []
  let depth = 0
  let from = 0
  const push = (to: number): void => {
    const raw = source.slice(from, to)
    const name = raw.startsWith('\\') ? NAME.exec(raw.slice(1))?.[0] ?? '' : ''
    if (raw) tags.push(name ? { name, value: raw.slice(1 + name.length) } : { name: '', value: raw })
    from = to
  }
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '(') depth++
    else if (source[i] === ')') depth = Math.max(0, depth - 1)
    else if (source[i] === '\\' && depth === 0) push(i)
  }
  push(source.length)
  return tags
}

export const writeTags = (tags: Tag[]): string =>
  tags.length ? `{${tags.map((t) => (t.name ? `\\${t.name}${t.value}` : t.value)).join('')}}` : ''

export const numbers = (value: string): number[] => (value.match(/-?(?:\d+(?:\.\d+)?|\.\d+)/g) ?? []).map(Number)

/** Up to three decimals, as subtitle tools write them. */
export const num = (n: number): string => String(Math.round(n * 1000) / 1000)
