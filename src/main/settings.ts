import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { changesFrom, type Settings, settingsSchema, withChanges, withUserKeys } from '../shared/settings'

const NAMES = { settings: 'settings.json', prompt: 'claude.md' }
const defaultFile = (name: string): string => join(app.getAppPath(), 'config', name)
const userFile = (name: string): string => join(app.getPath('userData'), name)

let current: Settings
let source = ''

function readJson(path: string, text: string): unknown {
  try { return JSON.parse(text) } catch (e) { throw new Error(`Помилка у файлі ${path}: ${(e as Error).message}`) }
}

function check(value: unknown): Settings {
  const result = settingsSchema.safeParse(value)
  if (result.success) return result.data
  const { path, message } = result.error.issues[0]
  throw new Error(`Неправильне значення параметра ${path.join('.')}: ${message}`)
}

function readFiles(): string[] {
  const user = userFile(NAMES.settings)
  return [readFileSync(defaultFile(NAMES.settings), 'utf8'), existsSync(user) ? readFileSync(user, 'utf8') : '{}']
}
function parse([base, user]: string[]): Settings {
  const changes = readJson(userFile(NAMES.settings), user)
  return withUserKeys(check(withChanges(readJson(defaultFile(NAMES.settings), base), changes)), changes)
}

/** True when something changed. After an error the old values stay. */
export function loadSettings(): boolean {
  const texts = readFiles()
  if (texts.join() === source) return false
  source = texts.join()
  current = parse(texts)
  return true
}

export const settings = (): Settings => current

function writeUserFile(name: string, text: string): void {
  const tmp = `${userFile(name)}.tmp`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, userFile(name))
}

export function saveSettings(next: Settings): void {
  // Throws on a mistake in the user file: writing over it would lose everything else that is there.
  const files = readFiles()
  parse(files)
  // A default key that the user's keys took away is not a change of the user.
  const base = withUserKeys(check(readJson(defaultFile(NAMES.settings), files[0])), readJson(userFile(NAMES.settings), files[1]))
  writeUserFile(NAMES.settings, JSON.stringify(changesFrom(base, check(next)) ?? {}, null, 2))
  loadSettings()
}

export function resetSettings(): void {
  for (const name of Object.values(NAMES)) rmSync(userFile(name), { force: true })
  loadSettings()
}

export const systemPrompt = (): string =>
  readFileSync(existsSync(userFile(NAMES.prompt)) ? userFile(NAMES.prompt) : defaultFile(NAMES.prompt), 'utf8')

export function savePrompt(text: string): void {
  if (!text.trim()) throw new Error('Правила перекладу не можуть бути порожніми')
  writeUserFile(NAMES.prompt, text)
}
