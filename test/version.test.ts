import { expect, test } from 'vitest'
import { isNewer } from '../src/shared/version'

test('versions compare by numbers, not by text', () => {
  expect(isNewer('1.10.0', '1.9.9')).toBe(true)
  expect(isNewer('1.2.1', '1.2.1')).toBe(false)
  expect(isNewer('1.2.9', '2.0.0')).toBe(false)
})
