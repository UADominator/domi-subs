import { expect, test } from 'vitest'
import { formatDuration, remainingTime, rulerStep } from '../src/shared/time'

test('a duration shows hours only when it has them', () => {
  expect(formatDuration(0)).toBe('0:00')
  expect(formatDuration(125_000)).toBe('2:05')
  expect(formatDuration(3_599_600)).toBe('1:00:00')
  expect(formatDuration(3_725_000)).toBe('1:02:05')
})

test('the remaining time follows the average speed', () => {
  expect(remainingTime(30_000, 25)).toBe(90_000)
  expect(remainingTime(30_000, 100)).toBe(0)
  expect(remainingTime(500, 0.2)).toBeNull()
  expect(remainingTime(500, null)).toBeNull()
})

test('the marks of the ruler keep their distance at every scale', () => {
  expect(rulerStep(0.1, 64, 1000)).toBe(1000)
  expect(rulerStep(1, 64, 1000)).toBe(1000)
  expect(rulerStep(0.002, 64, 1000)).toBe(60_000)
  for (let scale = 0.002; scale <= 1; scale *= 1.25) {
    const [big, small] = [rulerStep(scale, 64, 1000), rulerStep(scale, 7)]
    expect(big * scale).toBeGreaterThanOrEqual(64)
    expect(big % small).toBe(0)
  }
})
