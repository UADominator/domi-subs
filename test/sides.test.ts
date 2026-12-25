import { expect, test } from 'vitest'
import { type Block, checkedBlocks, oneBlock, TABS, withBorder, withMovedTab, withOpenTab } from '../src/renderer/src/state/sides'

const shape = (blocks: Block[]): string => blocks.map((b) => b.tabs.map((t) => (t === b.tab ? `[${t}]` : t)).join(' ')).join(' / ')

test('tabs change their order and go to blocks of their own', () => {
  const one = oneBlock('chat')
  expect(shape(withMovedTab(one, 'styles', { block: 0, at: 0 }))).toBe('[styles] episodes chat glossary fragments signs')
  expect(shape(withMovedTab(one, 'episodes', { block: 0, at: 3 }))).toBe('chat glossary [episodes] fragments signs styles')
  const two = withMovedTab(one, 'chat', { before: 1 })
  expect(shape(two)).toBe('episodes [glossary] fragments signs styles / [chat]')
  expect(two.map((b) => b.size)).toEqual([0.5, 0.5])
  const three = withMovedTab(two, 'glossary', { before: 0 })
  expect(shape(three)).toBe('[glossary] / episodes [fragments] signs styles / [chat]')
  expect(shape(withMovedTab(three, 'chat', { block: 0, at: 1 }))).toBe('glossary [chat] / episodes [fragments] signs styles')
  expect(shape(withMovedTab(three, 'glossary', { before: 3 }))).toBe('episodes [fragments] signs styles / [chat] / [glossary]')
  expect(withMovedTab(three, 'chat', { before: 3 })).toBe(three)
})

test('every tab can have its own block', () => {
  const all = TABS.slice(1).reduce((blocks, t) => withMovedTab(blocks, t, { before: blocks.length }), oneBlock('chat'))
  expect(all).toHaveLength(6)
  expect(all.reduce((sum, b) => sum + b.size, 0)).toBeCloseTo(1)
})

test('stored blocks keep each tab once', () => {
  const stored = [{ tabs: ['chat', 'gone', 'chat'], tab: 'gone', size: 0 }, { tabs: ['chat', 'signs'], tab: 'signs', size: 2 }] as unknown as Block[]
  expect(shape(checkedBlocks(stored, 'chat'))).toBe('[chat] episodes glossary fragments styles / [signs]')
  expect(shape(checkedBlocks(undefined, 'signs'))).toBe('episodes chat glossary fragments [signs] styles')
})

test('opening a tab and moving a border change only their blocks', () => {
  const two = withMovedTab(oneBlock('episodes'), 'chat', { before: 1 })
  expect(shape(withOpenTab(two, 'signs'))).toBe('episodes glossary fragments [signs] styles / [chat]')
  expect(withBorder(two, 0, 0.25).map((b) => b.size)).toEqual([0.25, 0.75])
})
