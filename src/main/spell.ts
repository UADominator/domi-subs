import { appendFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import { type Hunspell, loadModule } from 'hunspell-asm'
import { readIfExists } from './storage'

// Electron on Windows uses the system spellchecker, which has no Ukrainian without a language pack.
let engine: Hunspell | null = null
const userWords = (): string => join(app.getPath('userData'), 'words.txt')

export async function load(): Promise<void> {
  const dictionary = (name: string): Promise<Buffer> => readFile(join(app.getAppPath(), 'node_modules', 'dictionary-uk', name))
  const factory = await loadModule()
  const hunspell = factory.create(
    factory.mountBuffer(await dictionary('index.aff'), 'uk.aff'), factory.mountBuffer(await dictionary('index.dic'), 'uk.dic'))
  for (const word of (await readIfExists(userWords()))?.split('\n').filter(Boolean) ?? []) hunspell.addWord(word)
  engine = hunspell
}

/** null = the dictionary is not ready. */
export const isBadWord = (word: string): boolean | null => (engine ? !engine.spell(word) : null)
export const suggest = (word: string): string[] => engine?.suggest(word) ?? []

export async function addWord(word: string): Promise<void> {
  engine?.addWord(word)
  await appendFile(userWords(), `${word}\n`, 'utf8')
}
