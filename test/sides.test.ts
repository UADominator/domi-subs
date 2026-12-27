import { expect, test } from 'vitest'
import { type Block, checkedBlocks, oneBlock, TABS, withBorder, withMovedTab, withOpenTab } from '../src/renderer/src/state/sides'

const shape = (blocks: Block[]): string => blocks.map((b) => b.tabs.map((t) => (t === b.tab ? `[${t}]` : t)).join(' ')).join(' / ')

test('tabs change their order and go to blocks of their own', () => {
  const one = oneBlock('chat')
  expect(shape(withMovedTab(one, 'styles', { block: 0, at: 0 }))).toBe('[styles] episodes chat glossary fragments signs speech')
  expect(shape(withMovedTab(one, 'episodes', { block: 0, at: 3 }))).toBe('chat glossary [episodes] fragments signs styles speech')
  const two = withMovedTab(one, 'chat', { before: 1 })
  expect(shape(two)).toBe('episodes [glossary] fragments signs styles speech / [chat]')
  expect(two.map((b) => b.size)).toEqual([0.5, 0.5])
  const three = withMovedTab(two, 'glossary', { before: 0 })
  expect(shape(three)).toBe('[glossary] / episodes [fragments] signs styles speech / [chat]')
  expect(shape(withMovedTab(three, 'chat', { block: 0, at: 1 }))).toBe('glossary [chat] / episodes [fragments] signs styles speech')
  expect(shape(withMovedTab(three, 'glossary', { before: 3 }))).toBe('episodes [fragments] signs styles speech / [chat] / [glossary]')
  expect(withMovedTab(three, 'chat', { before: 3 })).toBe(three)
})

test('the blocks always fill the panel, and a block stays the same when its tabs change', () => {
  const two = withMovedTab(oneBlock('episodes'), 'chat', { before: 1 })
  expect(withMovedTab(two, 'chat', { block: 0, at: 0 }).map((b) => b.size)).toEqual([1])
  expect(checkedBlocks([{ ...two[0], size: 0.5 }], 'chat').map((b) => b.size)).toEqual([1])
  expect(withMovedTab(two, 'styles', { block: 0, at: 0 }).map((b) => b.id)).toEqual(two.map((b) => b.id))
  const three = withMovedTab(two, 'signs', { before: 0 })
  expect(new Set(three.map((b) => b.id)).size).toBe(3)
  expect(three.slice(1).map((b) => b.id)).toEqual(two.map((b) => b.id))
})

test('every tab can have its own block', () => {
  const all = TABS.slice(1).reduce((blocks, t) => withMovedTab(blocks, t, { before: blocks.length }), oneBlock('chat'))
  expect(all).toHaveLength(7)
  expect(all.reduce((sum, b) => sum + b.size, 0)).toBeCloseTo(1)
})

test('stored blocks keep each tab once', () => {
  const stored = [{ tabs: ['chat', 'gone', 'chat'], tab: 'gone', size: 0 }, { tabs: ['chat', 'signs'], tab: 'signs', size: 2 }] as unknown as Block[]
  expect(shape(checkedBlocks(stored, 'chat'))).toBe('[chat] episodes glossary fragments styles speech / [signs]')
  expect(shape(checkedBlocks(undefined, 'signs'))).toBe('episodes chat glossary fragments [signs] styles speech')
})

test('opening a tab and moving a border change only their blocks', () => {
  const two = withMovedTab(oneBlock('episodes'), 'chat', { before: 1 })
  expect(shape(withOpenTab(two, 'signs'))).toBe('episodes glossary fragments [signs] styles speech / [chat]')
  expect(withBorder(two, 0, 0.25).map((b) => b.size)).toEqual([0.25, 0.75])
})
