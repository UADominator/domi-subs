import { expect, test } from 'vitest'
import { formatDuration, remainingTime } from '../src/shared/time'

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
