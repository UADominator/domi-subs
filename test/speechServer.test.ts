import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, expect, test, vi } from 'vitest'
import { settings } from './helpers'

const folder = mkdtempSync(join(tmpdir(), 'domi-speech-'))
const inSpeech = (...parts: string[]): string => join(folder, 'speech', ...parts)

/** A server that needs a moment to end. */
class FakeServer extends EventEmitter {
  stderr = new EventEmitter()
  isKilled = false
  hasEnded = false
  kill(): void {
    this.isKilled = true
    setTimeout(() => { this.hasEnded = true; this.emit('close') }, 20)
  }
}
let servers: FakeServer[] = []
/** What still ran at each start. */
let leftovers: number[] = []
let isLoading = false
/** The download succeeds, and then this runs in place of tar. */
let unpack: (() => void) | null = null
let probing: Promise<unknown> = Promise.resolve()

vi.mock('electron', () => ({ app: { getPath: () => folder } }))
vi.mock('../src/main/settings', () => ({ settings: () => settings }))
vi.mock('../src/main/window', () => ({ sendToPage: () => {} }))
vi.mock('../src/main/download', () => ({
  download: (_remote: unknown, path: string, _onBytes: unknown, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    if (unpack) { writeFileSync(path, ''); resolve() }
    if (signal.aborted) reject(signal.reason)
    signal.addEventListener('abort', () => reject(signal.reason))
  })
}))
vi.mock('../src/main/ffmpeg', () => ({ probe: async () => { await probing; return { streams: [{ codec_type: 'audio' }] } }, ffmpeg: async () => Buffer.alloc(2) }))
vi.mock('node:child_process', async (original) => ({
  ...await original<typeof import('node:child_process')>(),
  execFile: (_file: string, _args: string[], _options: unknown, done: (e: Error | null) => void) => { unpack!(); done(null) },
  spawn: () => {
    leftovers.push(servers.filter((s) => !s.hasEnded).length)
    const server = new FakeServer()
    servers.push(server)
    return server
  }
}))
vi.stubGlobal('fetch', async (url: string) => {
  if (servers.at(-1)!.isKilled || (isLoading && url.endsWith('/health'))) throw new Error('fetch failed')
  return Response.json(url.endsWith('/props') ? { modalities: { audio: true } } : { text: 'a' })
})

let speech: typeof import('../src/main/speech')
const ownModel = (name: string): [string, string] => {
  const files: [string, string] = [inSpeech(`${name}.gguf`), inSpeech(`${name}-mmproj.gguf`)]
  for (const f of files) writeFileSync(f, '')
  return files
}
const addOwn = (name: string, signal = new AbortController().signal): Promise<string | null> => speech.addSpeechModel(...ownModel(name), () => {}, signal)
const names = (): string[] => JSON.parse(readFileSync(inSpeech('models.json'), 'utf8')).map((m: { name: string }) => m.name)

beforeEach(async () => {
  rmSync(inSpeech(), { recursive: true, force: true })
  mkdirSync(inSpeech('llama-b13729'), { recursive: true })
  servers = []
  leftovers = []
  isLoading = false
  unpack = null
  probing = Promise.resolve()
  vi.resetModules()
  speech = await import('../src/main/speech')
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

test('a download of a model does not block the engine that is ready', async () => {
  const downloading = speech.downloadSpeech(() => {})
  expect(await speech.prepareSpeech(() => {})).toBe(true)
  speech.cancelSpeechDownload()
  expect(await downloading).toBe(false)
})

test('the check of a model can be cancelled while the model loads', async () => {
  isLoading = true
  const cancel = new AbortController()
  const added = addOwn('big', cancel.signal)
  await vi.waitFor(() => expect(servers).toHaveLength(1))
  cancel.abort()
  expect(await added).toBeNull()
  await speech.unloadSpeech()
  expect(servers[0].hasEnded).toBe(true)
  expect(existsSync(inSpeech('models.json'))).toBe(false)
})

test('the check of a model can be cancelled while the engine unpacks', async () => {
  rmSync(inSpeech('llama-b13729'), { recursive: true })
  const cancel = new AbortController()
  unpack = () => cancel.abort()
  expect(await addOwn('a', cancel.signal)).toBeNull()
  expect(servers).toHaveLength(0)
})

test('a new server starts only after the old one has ended', async () => {
  await addOwn('a')
  await addOwn('b')
  expect(leftovers).toEqual([0, 0])
})

test('a request that still waits starts no server after the end', async () => {
  const id = await addOwn('a')
  let go = (): void => {}
  probing = new Promise<void>((resolve) => { go = resolve })
  const late = speech.transcribe({ video: 'x', start: 0, end: 1000, model: id!, language: '' })
  const failed = expect(late).rejects.toThrow()
  await speech.endSpeech()
  go()
  await failed
  expect(servers).toHaveLength(1)
})

test('models added and removed at the same time do not bring each other back', async () => {
  const a = await addOwn('a')
  await Promise.all([addOwn('b'), addOwn('c'), speech.removeSpeechModel(a!)])
  expect(names()).toEqual(['b', 'c'])
})

test('a model is removed only after the request that uses it', async () => {
  const id = await addOwn('a')
  let go = (): void => {}
  probing = new Promise<void>((resolve) => { go = resolve })
  const heard = speech.transcribe({ video: 'x', start: 0, end: 1000, model: id!, language: '' })
  const removed = speech.removeSpeechModel(id!)
  await new Promise((resolve) => { setTimeout(resolve, 50) })
  expect(names()).toEqual(['a'])
  go()
  expect(await heard).toBe('a')
  await removed
  expect(names()).toEqual([])
})
