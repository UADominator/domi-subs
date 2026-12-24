export interface FontNames { names: string[]; bold: boolean; italic: boolean }

const FAMILY = 1
const SUBFAMILY = 2
const FULL = 4
const TYPOGRAPHIC_FAMILY = 16
const WINDOWS = 3

/** Only .ttf and .otf. null for another format, such as a collection. */
export function readFontNames(data: ArrayBuffer): FontNames | null {
  const view = new DataView(data)
  const tag = (at: number): string => String.fromCharCode(...new Uint8Array(data, at, 4))
  try {
    if (!['\0\x01\0\0', 'OTTO', 'true'].includes(tag(0))) return null
    const tables = Array.from({ length: view.getUint16(4) }, (_, i) => 12 + i * 16)
    const entry = tables.find((at) => tag(at) === 'name')
    if (entry === undefined) return null
    const table = view.getUint32(entry + 8)
    const strings = table + view.getUint16(table + 4)
    const found = new Map<number, Set<string>>()
    for (let i = 0; i < view.getUint16(table + 2); i++) {
      const at = table + 6 + i * 12
      const id = view.getUint16(at + 6)
      if (view.getUint16(at) !== WINDOWS) continue
      const bytes = new Uint8Array(data, strings + view.getUint16(at + 10), view.getUint16(at + 8))
      found.set(id, (found.get(id) ?? new Set()).add(new TextDecoder('utf-16be').decode(bytes)))
    }
    const of = (id: number): string[] => [...(found.get(id) ?? [])]
    const kind = of(SUBFAMILY).join(' ')
    return {
      names: [...new Set([FAMILY, TYPOGRAPHIC_FAMILY, FULL].flatMap(of))], bold: /bold/i.test(kind), italic: /italic|oblique/i.test(kind)
    }
  } catch (e) {
    // A damaged font points outside the file.
    if (e instanceof RangeError) return null
    throw e
  }
}
