/** The side panel: blocks one under another, each with its own tabs. */

export const TABS = ['episodes', 'chat', 'glossary', 'fragments', 'signs', 'styles', 'speech'] as const
export type Tab = (typeof TABS)[number]

/** "size" is the share of the height. "id" stays when the tabs change. */
export interface Block { id: number; tabs: Tab[]; tab: Tab; size: number }

/** A place in the tabs of a block, or a new block before the block with this number. */
export type Target = { block: number; at: number } | { before: number }

export const oneBlock = (tab: Tab): Block[] => [{ id: 0, tabs: [...TABS], tab, size: 1 }]

/** The other blocks take the place of an empty one. */
function withoutEmpty(blocks: Block[]): Block[] {
  const kept = blocks.filter((b) => b.tabs.length)
  const all = kept.reduce((sum, b) => sum + b.size, 0)
  return kept.map((b) => ({ ...b, size: b.size / all }))
}

/** Stored blocks can miss a tab of a newer version, or have one that is gone. */
export function checkedBlocks(blocks: Block[] | undefined, tab: Tab): Block[] {
  const seen = new Set<Tab>()
  const known = (Array.isArray(blocks) ? blocks : []).flatMap((b, id) => {
    const tabs = b.tabs.filter((t) => TABS.includes(t) && !seen.has(t) && seen.add(t))
    return tabs.length ? [{ id, tabs, tab: tabs.includes(b.tab) ? b.tab : tabs[0], size: b.size > 0 ? b.size : 1 }] : []
  })
  if (!known.length) return oneBlock(TABS.includes(tab) ? tab : 'chat')
  const missing = TABS.filter((t) => !seen.has(t))
  return withoutEmpty(known).map((b, i) => (i ? b : { ...b, tabs: [...b.tabs, ...missing] }))
}

export const withOpenTab = (blocks: Block[], tab: Tab): Block[] => blocks.map((b) => (b.tabs.includes(tab) ? { ...b, tab } : b))

/** A block without tabs disappears. The moved tab is open in its new place. */
export function withMovedTab(blocks: Block[], tab: Tab, target: Target): Block[] {
  const from = blocks.findIndex((b) => b.tabs.includes(tab))
  const isAlone = blocks[from].tabs.length === 1
  if ('before' in target && isAlone && (target.before === from || target.before === from + 1)) return blocks
  const left = blocks.map((b, i): Block => {
    if (i !== from) return b
    const tabs = b.tabs.filter((t) => t !== tab)
    return { ...b, tabs, tab: b.tab === tab ? tabs[Math.min(b.tabs.indexOf(tab), tabs.length - 1)] : b.tab }
  })
  if ('before' in target) {
    const near = Math.min(target.before, left.length - 1)
    const size = isAlone ? blocks[from].size : left[near].size / 2
    const fitted = isAlone ? left : left.map((b, i) => (i === near ? { ...b, size } : b))
    const id = isAlone ? blocks[from].id : Math.max(...blocks.map((b) => b.id)) + 1
    return withoutEmpty([...fitted.slice(0, target.before), { id, tabs: [tab], tab, size }, ...fitted.slice(target.before)])
  }
  const old = blocks[from].tabs.indexOf(tab)
  const at = target.block === from && old < target.at ? target.at - 1 : target.at
  return withoutEmpty(left.map((b, i) => (i === target.block ? { ...b, tabs: [...b.tabs.slice(0, at), tab, ...b.tabs.slice(at)], tab } : b)))
}

/** Moves the border under the block. "share" is the part of both blocks that the upper one takes. */
export function withBorder(blocks: Block[], at: number, share: number): Block[] {
  const both = blocks[at].size + blocks[at + 1].size
  return blocks.map((b, i) => (i === at ? { ...b, size: both * share } : i === at + 1 ? { ...b, size: both * (1 - share) } : b))
}
