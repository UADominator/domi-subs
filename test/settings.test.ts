import { expect, test } from 'vitest'
import { changesFrom, withChanges } from '../src/shared/settings'
import { settings } from './helpers'

test('only changes are stored, and they give the same settings back', () => {
  const next = { ...settings, checks: { maxCharsPerSecond: 15 }, hotkeys: { ...settings.hotkeys, save: ['F9'] } }
  const changes = changesFrom(settings, next)
  expect(changes).toEqual({ checks: { maxCharsPerSecond: 15 }, hotkeys: { save: ['F9'] } })
  expect(withChanges(settings, changes)).toEqual(next)
  expect(changesFrom(settings, settings)).toBeUndefined()
})
