import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { availableParallelism } from 'node:os'
import { basename, dirname, join, parse } from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import type { SpeechModel, SpeechOptions } from '../shared/api'
import { MAX_SPEECH_MS } from '../shared/transcripts'
import { download, type Remote } from './download'
import { ffmpeg, type OnProgress, probe } from './ffmpeg'
import { settings } from './settings'
import { readIfExists, writeSafe } from './storage'
import { sendToPage } from './window'

/** A local server keeps the model in memory: llama.cpp for .gguf, whisper.cpp for .bin. */

interface Engine { /** With the version: a new one goes to another folder. */ folder: string; server: string; remotes: Record<string, Remote> }

const LLAMA_VERSION = 'b13729'
const LLAMA_RELEASE = `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_VERSION}/llama-${LLAMA_VERSION}-bin-`
const LLAMA: Engine = {
  folder: `llama-${LLAMA_VERSION}`,
  server: 'llama-server',
  // Vulkan: cards of all makers, or the processor without a card.
  remotes: {
    'win32-x64': { url: `${LLAMA_RELEASE}win-vulkan-x64.zip`, size: 31196067, sha256: '7d44fb73f38344cdcf69d92e1617586d34074e32ac7ec53c9c27d924f772edb2' },
    'linux-x64': { url: `${LLAMA_RELEASE}ubuntu-vulkan-x64.tar.gz`, size: 29531390, sha256: '5d42555c3cb8ca9094cde56b158dd30bad2e4f192a163d0b479c6bb621465817' }
  }
}

const WHISPER_VERSION = 'b5907'
const WHISPER_RELEASE = `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_VERSION}/whisper-bin-`
const WHISPER: Engine = {
  folder: `whisper-${WHISPER_VERSION}`,
  server: 'whisper-server',
  remotes: {
    'win32-x64': { url: `${WHISPER_RELEASE}x64.zip`, size: 9168428, sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b' },
    'linux-x64': { url: `${WHISPER_RELEASE}ubuntu-x64.tar.gz`, size: 10413708, sha256: 'a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd' }
  }
}
/** whisper.cpp has no Vulkan build. On the processor a phrase takes seconds. */
const WHISPER_CUDA: Engine = {
  folder: `${WHISPER.folder}-cuda`,
  server: WHISPER.server,
  remotes: { 'win32-x64': { url: `${WHISPER_RELEASE}win-cuda-12.4.0-x64.zip`, size: 735571214, sha256: '34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039' } }
}
const ENGINES = [LLAMA, WHISPER, WHISPER_CUDA]

const NVIDIA = 0x10de
async function hasNvidia(): Promise<boolean> {
  const info = await app.getGPUInfo('basic').catch(() => null) as { gpuDevice?: { vendorId: number }[] } | null
  return info?.gpuDevice?.some((d) => d.vendorId === NVIDIA) ?? false
}

const QWEN = 'https://huggingface.co/ggml-org/Qwen3-ASR-1.7B-GGUF/resolve/3b2c29585c2180452ccb14d3b6b58127f352400d/'
const ANIME_WHISPER = 'https://huggingface.co/Aratako/anime-whisper-ggml/resolve/35b467f144c62a3ab2d84bfbb517d6af5135444a/'
const BUILT_IN: { id: string; name: string; remotes: Remote[] }[] = [
  {
    id: 'qwen3-asr-1.7b', name: 'Qwen3-ASR 1.7B', remotes: [
      { url: `${QWEN}Qwen3-ASR-1.7B-Q8_0.gguf`, size: 2165035232, sha256: 'cd5f5ce9d7c9c03ff47d54d7f2726e63a39e61e3001640c5d08b6e4d3aed1e6d' },
      { url: `${QWEN}mmproj-Qwen3-ASR-1.7B-Q8_0.gguf`, size: 355709376, sha256: '24eaf9a96fa94fe36ed0c1de68d44cccdb3f2229ee614e5b1b5bab951bc37883' }
    ]
  },
  {
    id: 'anime-whisper', name: 'Anime Whisper', remotes: [
      { url: `${ANIME_WHISPER}ggml-anime-whisper-q8_0.bin`, size: 818305955, sha256: '6a04b7460bdcf2a16aa568c96dd670070abe553936c82fbbff86fc41d02ac3f3' }
    ]
  }
]

const SAMPLE_RATE = 16000
const CONTEXT = 4096
/** A model can repeat one word without end. */
const MAX_TOKENS = 1024
const POLL_MS = 200

/** "mmproj" turns the sound into input for a .gguf model. A .bin model has none. */
interface Files { id: string; name: string; model: string; mmproj: string | null }

const inSpeech = (...parts: string[]): string => join(app.getPath('userData'), 'speech', ...parts)
const fileOf = (r: Remote): string => inSpeech('models', basename(r.url))
const engineDir = (e: Engine): string => inSpeech(e.folder)
const engineFor = async (files: Files): Promise<Engine> => files.mmproj !== null ? LLAMA : process.platform === 'win32' && await hasNvidia() ? WHISPER_CUDA : WHISPER
const builtIn = (): Files[] => BUILT_IN.map(({ id, name, remotes: [model, mmproj] }) => ({ id, name, model: fileOf(model), mmproj: mmproj ? fileOf(mmproj) : null }))
const isReady = (m: Files): boolean => existsSync(m.model) && (m.mmproj === null || existsSync(m.mmproj))

const readOwn = async (): Promise<Files[]> => JSON.parse((await readIfExists(inSpeech('models.json'))) ?? '[]')
async function writeOwn(list: Files[]): Promise<void> {
  await mkdir(inSpeech(), { recursive: true })
  await writeSafe(inSpeech('models.json'), JSON.stringify(list, null, 2))
}

const allModels = async (): Promise<Files[]> => [...builtIn(), ...await readOwn()]
async function modelOf(id: string): Promise<Files> {
  const files = (await allModels()).find((m) => m.id === id)
  if (!files || !isReady(files)) throw new Error('Файлів моделі немає на диску')
  return files
}

export async function speechModels(): Promise<SpeechModel[]> {
  return Promise.all((await allModels()).map(async (m) => {
    const known = BUILT_IN.find((b) => b.id === m.id)
    return { id: m.id, name: m.name, isOwn: !known, isReady: isReady(m), size: known ? sizeOf(missing(await engineFor(m), known.remotes)) : 0 }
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
  } finally {
    loading = null
    if (isCleanupDue) cleanUp()
  }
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

async function installEngine(engine: Engine, remote: Remote, onBytes: (done: number) => void, signal: AbortSignal): Promise<void> {
  const archive = `${engineDir(engine)}-archive`
  const part = `${engineDir(engine)}-part`
  try {
    await fetchTo(remote, archive, onBytes, signal)
    await rm(part, { recursive: true, force: true })
    await mkdir(part)
    const isWindows = process.platform === 'win32'
    // The tar of Windows also reads zip. Only the Windows archive of llama.cpp has no folder around the files.
    const tar = isWindows ? join(process.env.SystemRoot!, 'System32', 'tar.exe') : 'tar'
    await promisify(execFile)(tar, ['-xf', archive, '-C', part, ...(isWindows && engine === LLAMA ? [] : ['--strip-components=1'])], { windowsHide: true })
    await rename(part, engineDir(engine))
  } finally {
    await rm(archive, { force: true })
    await rm(part, { recursive: true, force: true })
  }
  // Engines of older versions of the app. The user can keep own files here.
  for (const name of await readdir(inSpeech())) {
    if (/^(llama|whisper)-b\d+(-cuda)?(-part|-archive(\.part)?)?$/.test(name) && !ENGINES.some((e) => e.folder === name)) await rm(inSpeech(name), { recursive: true, force: true })
  }
}

const remoteOf = (e: Engine): Remote | undefined => e.remotes[`${process.platform}-${process.arch}`]
const sizeOf = (remotes: Remote[]): number => remotes.reduce((sum, r) => sum + r.size, 0)
function missing(engine: Engine, models: Remote[]): Remote[] {
  const remote = remoteOf(engine)
  return [...(remote && !existsSync(engineDir(engine)) ? [remote] : []), ...models.filter((r) => !existsSync(fileOf(r)))]
}

async function install(engine: Engine, models: Remote[], onProgress: OnProgress, signal: AbortSignal): Promise<void> {
  const engineRemote = remoteOf(engine)
  if (!engineRemote) throw new Error('Розпізнавання не працює на цьому комп’ютері')
  const remotes = missing(engine, models)
  const all = sizeOf(remotes)
  let before = 0
  for (const remote of remotes) {
    const onBytes = (done: number): void => onProgress((before + done) / all * 100)
    if (remote === engineRemote) await installEngine(engine, remote, onBytes, signal)
    else await fetchTo(remote, fileOf(remote), onBytes, signal)
    before += remote.size
  }
}

/** A new version of the app can need another engine. */
async function prepare(files: Files, onProgress: OnProgress, outer?: AbortSignal): Promise<boolean> {
  const engine = await engineFor(files)
  return existsSync(engineDir(engine)) || downloading((signal) => install(engine, [], onProgress, signal), outer)
}
export const prepareSpeech = async (id: string, onProgress: OnProgress): Promise<boolean> => prepare(await modelOf(id), onProgress)
export const downloadSpeech = (id: string, onProgress: OnProgress): Promise<boolean> => downloading(async (signal) => {
  const files = builtIn().find((m) => m.id === id)!
  await install(await engineFor(files), BUILT_IN.find((m) => m.id === id)!.remotes, onProgress, signal)
})

let adding = 0
/** The files stay where they are. The model joins the list only when it works. null = the user cancelled it. */
export async function addSpeechModel(model: string, mmproj: string | null, onProgress: OnProgress, signal: AbortSignal): Promise<string | null> {
  if (process.platform === 'win32' && mmproj === null && /[^ -~]/.test(basename(model))) throw new Error('Перейменуйте файл моделі латиницею')
  let id: string | null = null
  adding++
  try {
    if (!await prepare({ id: '', name: '', model, mmproj }, onProgress, signal)) return null
    const job = checkAndAdd(model, mmproj, signal)
    // Not after its turn: another request can take minutes.
    id = await Promise.race([job, new Promise<null>((resolve) => { signal.addEventListener('abort', () => resolve(null)) })])
    return id
  } finally {
    adding--
    if (id === null || isCleanupDue) cleanUp()
  }
}
const checkAndAdd = (model: string, mmproj: string | null, signal: AbortSignal): Promise<string> => inTurn(async () => {
  signal.throwIfAborted()
  const own = await readOwn()
  const known = own.find((m) => m.model === model)
  const files: Files = { id: known?.id ?? randomUUID(), name: parse(model).name, model, mmproj }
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

/** A download or a new model held it back. */
let isCleanupDue = false
const cleanUp = (): void => { void inTurn(removeUnusedEngines).catch(() => {}) }

/** The one for NVIDIA takes more than 1 GB. */
async function removeUnusedEngines(): Promise<void> {
  // A model that is not in the list yet can need its engine. The end of the app would leave half of a folder.
  isCleanupDue = loading !== null || adding > 0
  if (isCleanupDue || isQuitting) return
  const used = await Promise.all((await allModels()).filter(isReady).map(engineFor))
  // Windows does not delete the files of a running server. Without "live" one can still be ending.
  if (!live || !used.includes(live.engine)) await stopSpeech()
  for (const e of ENGINES) if (!used.includes(e)) await rm(engineDir(e), { recursive: true, force: true })
}

/** The files of the user stay. */
export const removeSpeechModel = (id: string): Promise<void> => inTurn(async () => {
  if (live?.id === id) await stopSpeech()
  const known = BUILT_IN.find((m) => m.id === id)
  if (known) for (const r of known.remotes) await rm(fileOf(r), { force: true })
  else await writeOwn((await readOwn()).filter((m) => m.id !== id))
  await removeUnusedEngines()
})

/** null when there are none or several. */
export async function mmprojBeside(model: string): Promise<string | null> {
  const found = (await readdir(dirname(model))).filter((f) => /mmproj.*\.gguf$/i.test(f))
  return found.length === 1 ? join(dirname(model), found[0]) : null
}

interface Live { id: string; engine: Engine; child: ChildProcess; url: string; key: string; closed: Promise<void>; /** The end of the log, once the server is gone. */ failure: string | null }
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
  const engine = await engineFor(files)
  const base = `http://127.0.0.1:${port}`
  // whisper.cpp on Windows crashes on a non-ASCII path: start in the folder of the model.
  const cwd = files.mmproj === null ? dirname(files.model) : undefined
  const common = ['-m', cwd ? basename(files.model) : files.model, '--host', '127.0.0.1', '--port', String(port)]
  // whisper.cpp has no keys: a secret path instead. With timestamps Anime Whisper starts the text with stray letters.
  const { args, health, url } = files.mmproj === null
    ? { args: [...common, '--request-path', `/${key}`, '-l', 'auto', '-nt', '-t', String(Math.max(1, Math.floor(availableParallelism() / 2)))], health: `${base}/${key}/health`, url: `${base}/${key}/inference` }
    : { args: [...common, '-mm', files.mmproj, '-c', String(CONTEXT), '-n', String(MAX_TOKENS), '-np', '1', '--temp', '0', '--offline', '--log-colors', 'off'], health: `${base}/health`, url: `${base}/v1/audio/transcriptions` }
  const child = spawn(join(engineDir(engine), process.platform === 'win32' ? `${engine.server}.exe` : engine.server), args, { cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, LLAMA_API_KEY: key } })
  let log = ''
  child.stderr!.on('data', (chunk: Buffer) => { log = (log + chunk).slice(-2000) })
  let onClosed = (): void => {}
  const mine: Live = { id: files.id, engine, child, url, key, closed: new Promise((resolve) => { onClosed = resolve }), failure: null }
  const end = (reason: string): void => {
    mine.failure ??= reason
    onClosed()
    if (!live || live === mine) sendToPage('speechLoaded', false)
  }
  child.on('error', (e) => end(e.message))
  child.on('close', () => end(log.trim().split('\n').slice(-3).join('\n')))
  live = mine
  while (!(await fetch(health).then((r) => r.ok, () => false))) {
    if (mine.failure !== null) throw new Error(`Не вдалося запустити модель «${files.name}»: ${mine.failure}`)
    await sleep(POLL_MS)
  }
  if (files.mmproj !== null) {
    const props = await fetch(`${base}/props`, { headers: { Authorization: `Bearer ${key}` } }).then((r) => r.json()) as { modalities?: { audio?: boolean } }
    if (!props.modalities?.audio) {
      await stopSpeech()
      throw new Error(`Модель «${files.name}» не розпізнає звук`)
    }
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
    const response = await fetch(server.url, { method: 'POST', headers: { Authorization: `Bearer ${server.key}` }, body: form })
    const answer = await response.json() as { text?: string; error?: string | { message: string } }
    if (!response.ok || answer.text === undefined) throw new Error(`Помилка розпізнавання: ${(typeof answer.error === 'string' ? answer.error : answer.error?.message) ?? response.status}`)
    // Whisper writes "…" for silence.
    return /[\p{L}\p{N}]/u.test(answer.text) ? answer.text.trim() : ''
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
  const files = await modelOf(model)
  if (!existsSync(engineDir(await engineFor(files)))) throw new Error('Рушій не завантажено. Натисніть «Розпізнати» на таймлайні.')
  const audio = (await probe(video)).streams.find((s) => s.codec_type === 'audio')
  if (!audio) throw new Error('У відео немає звуку')
  const pcm = await ffmpeg(['-ss', String(start / 1000), '-t', String((end - start) / 1000), '-i', video, '-map', '0:a:0', '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', 'pipe:1'])
  return ask(await serverFor(files), wav(pcm), language || (LANGUAGES[audio.tags?.language ?? ''] ?? null))
})
