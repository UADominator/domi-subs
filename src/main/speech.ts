import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import type { SpeechModel, SpeechOptions } from '../shared/api'
import { MAX_SPEECH_MS } from '../shared/transcripts'
import { download, type Remote } from './download'
import { ffmpeg, type OnProgress, probe } from './ffmpeg'
import { settings } from './settings'
import { readIfExists, writeSafe } from './storage'
import { sendToPage } from './window'

/** llama.cpp runs as a local server and keeps the model in memory. */

const VERSION = 'b13729'
const RELEASE = `https://github.com/ggml-org/llama.cpp/releases/download/${VERSION}/llama-${VERSION}-bin-`
/** Vulkan: works with cards of all makers, and without a card on the processor. */
const ENGINES: Record<string, Remote> = {
  'win32-x64': { url: `${RELEASE}win-vulkan-x64.zip`, size: 31196067, sha256: '7d44fb73f38344cdcf69d92e1617586d34074e32ac7ec53c9c27d924f772edb2' },
  'linux-x64': { url: `${RELEASE}ubuntu-vulkan-x64.tar.gz`, size: 29531390, sha256: '5d42555c3cb8ca9094cde56b158dd30bad2e4f192a163d0b479c6bb621465817' }
}

const QWEN = 'https://huggingface.co/ggml-org/Qwen3-ASR-1.7B-GGUF/resolve/3b2c29585c2180452ccb14d3b6b58127f352400d/'
const QWEN_FILES: Remote[] = [
  { url: `${QWEN}Qwen3-ASR-1.7B-Q8_0.gguf`, size: 2165035232, sha256: 'cd5f5ce9d7c9c03ff47d54d7f2726e63a39e61e3001640c5d08b6e4d3aed1e6d' },
  { url: `${QWEN}mmproj-Qwen3-ASR-1.7B-Q8_0.gguf`, size: 355709376, sha256: '24eaf9a96fa94fe36ed0c1de68d44cccdb3f2229ee614e5b1b5bab951bc37883' }
]
const QWEN_ID = 'qwen3-asr-1.7b'

const SAMPLE_RATE = 16000
const CONTEXT = 4096
/** A model can repeat one word without end. */
const MAX_TOKENS = 1024
const POLL_MS = 200

/** "mmproj" turns the sound into input for the model. */
interface Files { id: string; name: string; model: string; mmproj: string }

const inSpeech = (...parts: string[]): string => join(app.getPath('userData'), 'speech', ...parts)
const fileOf = (r: Remote): string => inSpeech('models', basename(r.url))
const engineDir = (): string => inSpeech(`llama-${VERSION}`)
const qwen = (): Files => ({ id: QWEN_ID, name: 'Qwen3-ASR 1.7B', model: fileOf(QWEN_FILES[0]), mmproj: fileOf(QWEN_FILES[1]) })

const readOwn = async (): Promise<Files[]> => JSON.parse((await readIfExists(inSpeech('models.json'))) ?? '[]')
async function writeOwn(list: Files[]): Promise<void> {
  await mkdir(inSpeech(), { recursive: true })
  await writeSafe(inSpeech('models.json'), JSON.stringify(list, null, 2))
}

export async function speechModels(): Promise<SpeechModel[]> {
  return [qwen(), ...await readOwn()].map((m) => ({
    id: m.id, name: m.name, isOwn: m.id !== QWEN_ID, isReady: existsSync(m.model) && existsSync(m.mmproj)
  }))
}

let loading: AbortController | null = null
let downloaded: Promise<unknown> = Promise.resolve()
export const cancelSpeechDownload = (): void => loading?.abort()

/** false when the user cancelled it. "outer" belongs to a longer job that needs the files. */
function downloading(work: (signal: AbortSignal) => Promise<void>, outer?: AbortSignal): Promise<boolean> {
  if (loading) return Promise.reject(new Error('Завантаження вже триває'))
  const job = cancellable(work, outer)
  downloaded = job.catch(() => {})
  return job
}
async function cancellable(work: (signal: AbortSignal) => Promise<void>, outer?: AbortSignal): Promise<boolean> {
  loading = new AbortController()
  const signal = outer ? AbortSignal.any([loading.signal, outer]) : loading.signal
  try {
    await work(signal)
    // The unpacking does not stop on a cancel.
    return !signal.aborted
  } catch (e) {
    if (signal.aborted) return false
    throw e
  } finally { loading = null }
}

/** A half-written file never gets the final name. */
async function fetchTo(remote: Remote, path: string, onBytes: (done: number) => void, signal: AbortSignal): Promise<void> {
  const part = `${path}.part`
  await mkdir(dirname(path), { recursive: true })
  try {
    await download(remote, part, onBytes, signal)
    await rename(part, path)
  } finally { await rm(part, { force: true }) }
}

async function installEngine(remote: Remote, onBytes: (done: number) => void, signal: AbortSignal): Promise<void> {
  const archive = inSpeech(basename(remote.url))
  const part = `${engineDir()}-part`
  try {
    await fetchTo(remote, archive, onBytes, signal)
    await rm(part, { recursive: true, force: true })
    await mkdir(part)
    const isWindows = process.platform === 'win32'
    // The tar of Windows also reads zip. Only the Linux archive has a folder around the files.
    const tar = isWindows ? join(process.env.SystemRoot!, 'System32', 'tar.exe') : 'tar'
    await promisify(execFile)(tar, ['-xf', archive, '-C', part, ...(isWindows ? [] : ['--strip-components=1'])], { windowsHide: true })
    await rename(part, engineDir())
  } finally {
    await rm(archive, { force: true })
    await rm(part, { recursive: true, force: true })
  }
  // Engines of older versions of the app. The user can keep own files here.
  for (const name of await readdir(inSpeech())) {
    if (/^llama-b\d+(-part|-bin-.+\.(zip|tar\.gz)(\.part)?)?$/.test(name) && name !== basename(engineDir())) await rm(inSpeech(name), { recursive: true, force: true })
  }
}

async function install(models: Remote[], onProgress: OnProgress, signal: AbortSignal): Promise<void> {
  const engine = ENGINES[`${process.platform}-${process.arch}`]
  if (!engine) throw new Error('Розпізнавання мовлення не працює на цьому комп’ютері')
  const jobs = [
    ...(existsSync(engineDir()) ? [] : [{ remote: engine, run: installEngine }]),
    ...models.filter((r) => !existsSync(fileOf(r))).map((remote) => ({
      remote, run: (r: Remote, onBytes: (done: number) => void, s: AbortSignal) => fetchTo(r, fileOf(r), onBytes, s)
    }))
  ]
  const all = jobs.reduce((sum, j) => sum + j.remote.size, 0)
  let before = 0
  for (const { remote, run } of jobs) {
    await run(remote, (done) => onProgress((before + done) / all * 100), signal)
    before += remote.size
  }
}

/** A new version of the app can need another engine. */
export const prepareSpeech = async (onProgress: OnProgress, outer?: AbortSignal): Promise<boolean> =>
  existsSync(engineDir()) || downloading((signal) => install([], onProgress, signal), outer)
export const downloadSpeech = (onProgress: OnProgress): Promise<boolean> => downloading((signal) => install(QWEN_FILES, onProgress, signal))

/** The files stay where they are. The model joins the list only when it works. null = the user cancelled it. */
export async function addSpeechModel(model: string, mmproj: string, onProgress: OnProgress, signal: AbortSignal): Promise<string | null> {
  if (!await prepareSpeech(onProgress, signal)) return null
  const job = inTurn(async () => {
    signal.throwIfAborted()
    const own = await readOwn()
    const known = own.find((m) => m.model === model)
    const files: Files = { id: known?.id ?? randomUUID(), name: basename(model, '.gguf'), model, mmproj }
    const stop = (): void => { void stopSpeech() }
    signal.addEventListener('abort', stop)
    try {
      await stopSpeech()
      await ask(await serverFor(files, signal), wav(Buffer.alloc(SAMPLE_RATE * 2)), null)
    } finally { signal.removeEventListener('abort', stop) }
    signal.throwIfAborted()
    await writeOwn([...own.filter((m) => m !== known), files])
    return files.id
  })
  // Not after its turn: another request can take minutes.
  return Promise.race([job, new Promise<null>((resolve) => { signal.addEventListener('abort', () => resolve(null)) })])
}

/** The files of the user stay. */
export const removeSpeechModel = (id: string): Promise<void> => inTurn(async () => {
  if (live?.id === id) await stopSpeech()
  if (id === QWEN_ID) for (const r of QWEN_FILES) await rm(fileOf(r), { force: true })
  else await writeOwn((await readOwn()).filter((m) => m.id !== id))
})

/** null when there are none or several. */
export async function mmprojBeside(model: string): Promise<string | null> {
  const found = (await readdir(dirname(model))).filter((f) => /mmproj.*\.gguf$/i.test(f))
  return found.length === 1 ? join(dirname(model), found[0]) : null
}

interface Live { id: string; child: ChildProcess; url: string; key: string; closed: Promise<void>; /** The end of the log, once the server is gone. */ failure: string | null }
let live: Live | null = null
let idle: ReturnType<typeof setTimeout> | undefined

function stopIdle(): void { clearTimeout(idle); idle = undefined }
function startIdle(): void {
  stopIdle()
  idle = setTimeout(() => void stopSpeech(), settings().speech.idleMinutes * 60_000)
}
export const updateIdle = (): void => { if (idle) startIdle() }

let stopped: Promise<void> = Promise.resolve()
/** Also waits for a server that is already ending. */
async function stopSpeech(): Promise<void> {
  stopIdle()
  const old = live
  live = null
  if (old) {
    old.child.kill()
    stopped = old.closed
  }
  await stopped
}

let isQuitting = false
/** A cancelled download still has to delete its unfinished file. */
export async function endSpeech(): Promise<void> {
  isQuitting = true
  await Promise.all([downloaded, stopSpeech()])
}

const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const probeServer = createServer()
  probeServer.once('error', reject)
  probeServer.listen(0, '127.0.0.1', () => {
    const { port } = probeServer.address() as { port: number }
    probeServer.close(() => resolve(port))
  })
})

const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms) })

async function serverFor(files: Files, signal?: AbortSignal): Promise<Live> {
  if (live?.id === files.id && live.failure === null) return live
  // The memory of the card has room for one model.
  await stopSpeech()
  const port = await freePort()
  signal?.throwIfAborted()
  // A queued request: its server would outlive the app.
  if (isQuitting) throw new Error('Програма закривається')
  // Without a key any web page on this computer could use the server.
  const key = randomUUID()
  const child = spawn(join(engineDir(), process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'), [
    '-m', files.model, '-mm', files.mmproj, '--host', '127.0.0.1', '--port', String(port), '-c', String(CONTEXT), '-n', String(MAX_TOKENS), '-np', '1', '--temp', '0', '--offline', '--log-colors', 'off'
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, LLAMA_API_KEY: key } })
  let log = ''
  child.stderr!.on('data', (chunk: Buffer) => { log = (log + chunk).slice(-2000) })
  let onClosed = (): void => {}
  const mine: Live = { id: files.id, child, url: `http://127.0.0.1:${port}`, key, closed: new Promise((resolve) => { onClosed = resolve }), failure: null }
  const end = (reason: string): void => {
    mine.failure ??= reason
    onClosed()
    if (!live || live === mine) sendToPage('speechLoaded', false)
  }
  child.on('error', (e) => end(e.message))
  child.on('close', () => end(log.trim().split('\n').slice(-3).join('\n')))
  live = mine
  while (!(await fetch(`${mine.url}/health`).then((r) => r.ok, () => false))) {
    if (mine.failure !== null) throw new Error(`Не вдалося запустити модель «${files.name}»: ${mine.failure}`)
    await sleep(POLL_MS)
  }
  const props = await fetch(`${mine.url}/props`, { headers: { Authorization: `Bearer ${key}` } }).then((r) => r.json()) as { modalities?: { audio?: boolean } }
  if (!props.modalities?.audio) {
    await stopSpeech()
    throw new Error(`Модель «${files.name}» не розпізнає мовлення`)
  }
  sendToPage('speechLoaded', true)
  return mine
}

/** 16 bit, one channel. */
function wav(pcm: Buffer): Buffer<ArrayBuffer> {
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + pcm.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(SAMPLE_RATE, 24)
  head.writeUInt32LE(SAMPLE_RATE * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([head, pcm])
}

async function ask(server: Live, sound: Buffer<ArrayBuffer>, language: string | null): Promise<string> {
  stopIdle()
  const form = new FormData()
  form.set('file', new Blob([sound]), 'speech.wav')
  if (language) form.set('language', language)
  try {
    const response = await fetch(`${server.url}/v1/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${server.key}` }, body: form })
    const answer = await response.json() as { text?: string; error?: { message: string } }
    if (!response.ok || answer.text === undefined) throw new Error(`Помилка розпізнавання: ${answer.error?.message ?? response.status}`)
    return answer.text.trim()
  } finally {
    startIdle()
  }
}

/** One request at a time: a change of the model must not stop another one. */
let queue: Promise<unknown> = Promise.resolve()
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const job = queue.then(task)
  queue = job.catch(() => {})
  return job
}

export const unloadSpeech = (): Promise<void> => inTurn(stopSpeech)

/** Codes of the tracks -> codes of the models. Without a code the model finds the language itself. */
const LANGUAGES: Record<string, string> = { jpn: 'ja', ja: 'ja', chi: 'zh', zho: 'zh', zh: 'zh' }

/** Listens to the track that the player plays. Empty when nobody speaks. */
export const transcribe = ({ video, start, end, model, language }: SpeechOptions): Promise<string> => inTurn(async () => {
  if (end - start > MAX_SPEECH_MS) throw new Error(`Фрагмент задовгий, можна до ${MAX_SPEECH_MS / 1000} с`)
  const files = [qwen(), ...await readOwn()].find((m) => m.id === model)
  if (!files || !existsSync(files.model) || !existsSync(files.mmproj)) throw new Error('Файлів моделі немає на диску')
  if (!existsSync(engineDir())) throw new Error('Рушій не завантажено. Натисніть «Розпізнати» на таймлайні.')
  const audio = (await probe(video)).streams.find((s) => s.codec_type === 'audio')
  if (!audio) throw new Error('У відео немає звуку')
  const pcm = await ffmpeg(['-ss', String(start / 1000), '-t', String((end - start) / 1000), '-i', video, '-map', '0:a:0', '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', 'pipe:1'])
  return ask(await serverFor(files), wav(pcm), language || (LANGUAGES[audio.tags?.language ?? ''] ?? null))
})
