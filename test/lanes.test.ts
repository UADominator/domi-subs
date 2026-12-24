import { expect, test } from 'vitest'
import { layLanes } from '../src/shared/lanes'

test('only lines that overlap share the height', () => {
  const items = [[0, 1000], [990, 2000], [3000, 6000], [3500, 4000], [4000, 5000], [3600, 3900], [7000, 8000]].map(([start, end]) => ({ start, end }))
  const lanes = layLanes(items)
  expect(items.map((i) => [lanes.get(i)!.index, lanes.get(i)!.count])).toEqual([[0, 1], [0, 1], [0, 3], [1, 3], [1, 3], [2, 3], [0, 1]])
})
