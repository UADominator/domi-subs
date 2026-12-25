import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, test, vi } from 'vitest'
import { changesFrom, settingsSchema, withChanges, withUserKeys } from '../src/shared/settings'
import { settings } from './helpers'

const folder = mkdtempSync(join(tmpdir(), 'domi-settings-'))
vi.mock('electron', () => ({ app: { getAppPath: () => process.cwd(), getPath: () => folder } }))
const main = await import('../src/main/settings')
afterAll(() => rmSync(folder, { recursive: true, force: true }))

test('only changes are stored, and they give the same settings back', () => {
  const next = { ...settings, checks: { maxCharsPerSecond: 15 }, hotkeys: { ...settings.hotkeys, save: ['F9'] } }
  const changes = changesFrom(settings, next)
  expect(changes).toEqual({ checks: { maxCharsPerSecond: 15 }, hotkeys: { save: ['F9'] } })
  expect(withChanges(settings, changes)).toEqual(next)
  expect(changesFrom(settings, settings)).toBeUndefined()
})

test('a key of the user is not taken by a new default', () => {
  const changes = { hotkeys: { startHere: ['F3', 'S'] } }
  const { hotkeys } = withUserKeys(settingsSchema.parse(withChanges(settings, changes)), changes)
  expect(hotkeys.startHere).toEqual(['F3', 'S'])
  expect(hotkeys.stop).toEqual([])
  expect(hotkeys.loop).toEqual(['L'])
})

test('a default key that the user took comes back when the user frees it', () => {
  const file = join(folder, 'settings.json')
  writeFileSync(file, JSON.stringify({ hotkeys: { approve: ['L'] } }))
  main.loadSettings()
  expect(main.settings().hotkeys.loop).toEqual([])
  main.saveSettings({ ...main.settings(), checks: { maxCharsPerSecond: 15 } })
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ checks: { maxCharsPerSecond: 15 }, hotkeys: { approve: ['L'] } })
  const next = main.settings()
  main.saveSettings({ ...next, hotkeys: { ...next.hotkeys, approve: settings.hotkeys.approve } })
  expect(main.settings().hotkeys.loop).toEqual(['L'])
})
