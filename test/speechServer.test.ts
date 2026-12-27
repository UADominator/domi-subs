import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest'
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
    this.emit('killed')
    setTimeout(() => { this.hasEnded = true; this.emit('close') }, 20)
  }
}
let servers: FakeServer[] = []
/** What still ran at each start. */
let leftovers: number[] = []
let isLoading = false
/** The request with the sound lasts until the server is killed. */
let isHearing = false
let gpu = 0
let answer = 'a'
let started: { file: string; args: string[]; cwd?: string }[] = []
const asked: string[] = []
/** The download succeeds, and then this runs in place of tar. */
let unpack: (() => void) | null = null
let probing: Promise<unknown> = Promise.resolve()

vi.mock('electron', () => ({ app: { getPath: () => folder, getGPUInfo: async () => ({ gpuDevice: [{ vendorId: gpu }] }) } }))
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
  spawn: (file: string, args: string[], { cwd }: { cwd?: string }) => {
    started.push({ file, args, cwd })
    leftovers.push(servers.filter((s) => !s.hasEnded).length)
    const server = new FakeServer()
    servers.push(server)
    return server
  }
}))
vi.stubGlobal('fetch', async (url: string) => {
  asked.push(url)
  if (servers.at(-1)!.isKilled || (isLoading && url.endsWith('/health'))) throw new Error('fetch failed')
  if (isHearing && url.endsWith('/inference')) {
    await new Promise((resolve) => { servers.at(-1)!.once('killed', resolve) })
    throw new Error('fetch failed')
  }
  return Response.json(url.endsWith('/props') ? { modalities: { audio: true } } : { text: answer })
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
  isHearing = false
  gpu = 0
  answer = 'a'
  started = []
  asked.length = 0
  unpack = null
  probing = Promise.resolve()
  vi.resetModules()
  speech = await import('../src/main/speech')
})
// A cleanup in the queue would delete the engines of the next test.
afterEach(() => speech.unloadSpeech())
afterAll(() => rmSync(folder, { recursive: true, force: true }))

test('a download of a model does not block the engine that is ready', async () => {
  const ready = await addOwn('a')
  const downloading = speech.downloadSpeech('anime-whisper', () => {})
  expect(await speech.prepareSpeech(ready!, () => {})).toBe(true)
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
  await speech.unloadSpeech()
  expect(existsSync(inSpeech('llama-b13729'))).toBe(false)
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

const addBin = (name: string): Promise<string | null> => {
  writeFileSync(inSpeech(`${name}.bin`), '')
  return speech.addSpeechModel(inSpeech(`${name}.bin`), null, () => {}, new AbortController().signal)
}
const hear = (id: string): Promise<string> => speech.transcribe({ video: 'x', start: 0, end: 1000, model: id, language: '' })

test('a .bin model runs in whisper.cpp behind a secret path', async () => {
  mkdirSync(inSpeech('whisper-b5907'))
  const id = await addBin('w')
  expect(names()).toEqual(['w'])
  expect(started[0].file).toContain('whisper-b5907')
  expect(started[0].file).toContain('whisper-server')
  const secret = started[0].args[started[0].args.indexOf('--request-path') + 1]
  expect(secret).toMatch(/^\/[\da-f-]{36}$/)
  expect(await hear(id!)).toBe('a')
  expect(asked.every((url) => url.includes(secret))).toBe(true)
})

test('a text without letters means that nobody speaks', async () => {
  const id = await addOwn('a')
  answer = '…\n'
  expect(await hear(id!)).toBe('')
})

test.runIf(process.platform === 'win32')('a card of NVIDIA gets its own build of whisper.cpp', async () => {
  gpu = 0x10de
  mkdirSync(inSpeech('whisper-b5907-cuda'))
  await addBin('w')
  expect(started[0].file).toContain('whisper-b5907-cuda')
})

test('an engine goes together with its last model', async () => {
  mkdirSync(inSpeech('whisper-b5907'))
  const a = await addBin('a')
  const b = await addBin('b')
  await addOwn('c')
  await speech.removeSpeechModel(a!)
  expect(existsSync(inSpeech('whisper-b5907'))).toBe(true)
  await speech.removeSpeechModel(b!)
  expect(existsSync(inSpeech('whisper-b5907'))).toBe(false)
  expect(existsSync(inSpeech('llama-b13729'))).toBe(true)
})

test('the engine stays while a new model is being added', async () => {
  const a = await addOwn('a')
  await Promise.all([addOwn('b'), speech.removeSpeechModel(a!)])
  expect(names()).toEqual(['b'])
  expect(existsSync(inSpeech('llama-b13729'))).toBe(true)
})

test('whisper.cpp gets no folder in the path of the model', async () => {
  mkdirSync(inSpeech('whisper-b5907'))
  mkdirSync(inSpeech('модель'))
  await addBin('модель/w')
  expect(started[0].args[started[0].args.indexOf('-m') + 1]).toBe('w.bin')
  expect(started[0].cwd).toBe(inSpeech('модель'))
})

test.runIf(process.platform === 'win32')('a .bin model with a name that whisper.cpp cannot open is refused before the download', async () => {
  await expect(addBin('модель')).rejects.toThrow('латиницею')
  expect(servers).toHaveLength(0)
})

test('an engine goes when the check of its first model fails', async () => {
  unpack = () => {}
  isLoading = true
  const failed = expect(addBin('w')).rejects.toThrow('Не вдалося запустити')
  await vi.waitFor(() => expect(servers).toHaveLength(1))
  expect(existsSync(inSpeech('whisper-b5907'))).toBe(true)
  servers[0].emit('close')
  await failed
  await speech.unloadSpeech()
  expect(existsSync(inSpeech('whisper-b5907'))).toBe(false)
})

test('an engine goes only after its server has ended', async () => {
  mkdirSync(inSpeech('whisper-b5907'))
  const a = await addBin('a')
  await addBin('b')
  rmSync(inSpeech('b.bin'))
  await speech.removeSpeechModel(a!)
  expect(servers[1].hasEnded).toBe(true)
  expect(existsSync(inSpeech('whisper-b5907'))).toBe(false)
})

test('an engine goes only after the server of a cancelled check has ended', async () => {
  mkdirSync(inSpeech('whisper-b5907'))
  writeFileSync(inSpeech('w.bin'), '')
  isHearing = true
  const cancel = new AbortController()
  const added = speech.addSpeechModel(inSpeech('w.bin'), null, () => {}, cancel.signal)
  await vi.waitFor(() => expect(asked.some((url) => url.endsWith('/inference'))).toBe(true))
  let wasThere = false
  servers[0].prependListener('close', () => { wasThere = existsSync(inSpeech('whisper-b5907')) })
  cancel.abort()
  expect(await added).toBeNull()
  await speech.unloadSpeech()
  expect(wasThere).toBe(true)
  expect(existsSync(inSpeech('whisper-b5907'))).toBe(false)
})

test('an engine that a download kept goes after the download', async () => {
  mkdirSync(inSpeech('whisper-b5907'))
  isLoading = true
  const failed = expect(addBin('w')).rejects.toThrow('Не вдалося запустити')
  await vi.waitFor(() => expect(servers).toHaveLength(1))
  const downloading = speech.downloadSpeech('qwen3-asr-1.7b', () => {})
  servers[0].emit('close')
  await failed
  await speech.unloadSpeech()
  expect(existsSync(inSpeech('whisper-b5907'))).toBe(true)
  speech.cancelSpeechDownload()
  expect(await downloading).toBe(false)
  await speech.unloadSpeech()
  expect(existsSync(inSpeech('whisper-b5907'))).toBe(false)
})
