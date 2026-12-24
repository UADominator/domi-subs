import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { readTrack, type TrackFile } from '../shared/tracks'
import { ffmpeg, type Probe, type Stream } from './ffmpeg'
import { prefsOf, workPath } from './folders'
import { recognize } from './ocr'
import { type Picture, readPgs, toColorPng } from './pgs'
import { serve } from './protocol'
import { settings } from './settings'
import { cacheDir } from './storage'
import { sendToPage } from './window'

const TEXT_CODECS = ['ass', 'ssa', 'subrip', 'mov_text', 'webvtt', 'text']
const IMAGE_CODEC = 'hdmv_pgs_subtitle'
const FILES = ['.ass', '.ssa', '.srt', '.vtt']

async function readSubs(path: string): Promise<string> {
  if (extname(path).toLowerCase() === '.ass') return readFile(path, 'utf8')
  return (await ffmpeg(['-i', path, '-map', '0:s:0', '-f', 'ass', 'pipe:1'])).toString('utf8')
}

const streamId = (s: Stream): string => `stream:${s.index}`
const streamLabel = ({ tags = {}, index }: Stream): string =>
  [tags.language?.toUpperCase(), tags.title].filter(Boolean).join(' · ') || `Доріжка ${index}`

/** One run of ffmpeg reads the video once for all streams. */
async function extract(path: string, streams: Stream[], format: string, extension: string): Promise<Map<Stream, string>> {
  const dir = await cacheDir(path)
  const files = new Map(streams.map((s) => [s, join(dir, `subs-${s.index}.${extension}`)]))
  const missing = [...files].filter(([, f]) => !existsSync(f))
  if (missing.length) {
    await ffmpeg(['-i', path, ...missing.flatMap(([s, f]) => ['-map', `0:${s.index}`, ...(format === 'sup' ? ['-c', 'copy'] : []), '-f', format, `${f}.part`])])
    for (const [, f] of missing) await rename(`${f}.part`, f)
  }
  return files
}

async function textTracks(path: string, streams: Stream[]): Promise<TrackFile[]> {
  if (!streams.length) return []
  const files = await extract(path, streams, 'ass', 'ass')
  return Promise.all([...files].map(async ([s, f]) => ({ id: streamId(s), label: streamLabel(s), text: await readFile(f, 'utf8') })))
}

/** Two openings of one video use the same temporary files: the second waits for the first. */
const running = new Map<string, Promise<TrackFile[]>>()
function shared(key: string, work: () => Promise<TrackFile[]>): Promise<TrackFile[]> {
  const job = running.get(key) ?? work().finally(() => running.delete(key))
  running.set(key, job)
  return job
}

interface Recognized { text: string; pictures: { start: number; end: number; file: string }[] }

/** The pictures in their own colours, for the video. */
async function saveColors(images: Picture[], dir: string): Promise<void> {
  if (existsSync(dir)) return
  const part = `${dir}-part`
  await rm(part, { recursive: true, force: true })
  await mkdir(part)
  for (const [i, p] of images.entries()) await writeFile(join(part, `${i}.png`), toColorPng(p))
  await rename(part, dir)
}

/** Blu-ray subtitles are images. The result and the images stay in the cache. */
async function imageTracks(path: string, streams: Stream[], onStart: () => void): Promise<TrackFile[]> {
  const { languages } = settings().ocr
  const readable = streams.filter((s) => languages[s.tags?.language ?? ''])
  if (!readable.length) return []
  onStart()
  const files = await extract(path, readable, 'sup', 'sup')
  const seen = new Set<string>()
  const tracks: TrackFile[] = []
  for (const [stream, file] of files) {
    const images = readPgs(await readFile(file))
    // Some discs have a track twice, a few milliseconds apart: only the pictures are compared.
    const hash = createHash('sha1')
    images.forEach((p) => hash.update(p.pixels))
    const key = hash.digest('hex')
    if (seen.has(key)) continue
    seen.add(key)
    const language = languages[stream.tags!.language]
    const dir = `${file}-${language}-${key}`
    // Another version can read other pictures from the same file: the key keeps their results apart.
    if (!existsSync(dir)) {
      const part = `${dir}-part`
      await rm(part, { recursive: true, force: true })
      await mkdir(part)
      const { text, pictures } = await recognize(images, language)
      const saved = await Promise.all(pictures.map(async ({ start, end, png }, i) => {
        await writeFile(join(part, `${i}.png`), png)
        return { start, end, file: `${i}.png` }
      }))
      await writeFile(join(part, 'track.json'), JSON.stringify({ text, pictures: saved } satisfies Recognized))
      await rename(part, dir)
    }
    const colors = `${file}-color-${key}`
    await saveColors(images, colors)
    const { text, pictures } = JSON.parse(await readFile(join(dir, 'track.json'), 'utf8')) as Recognized
    tracks.push({
      id: streamId(stream), label: `${streamLabel(stream)} (розпізнано)`, text,
      pictures: pictures.map((p, i) => {
        const { x, y, width, height, screenWidth, screenHeight } = images[i]
        return { start: p.start, end: p.end, url: serve(join(dir, p.file)), colorUrl: serve(join(colors, `${i}.png`)), x, y, width, height, screenWidth, screenHeight }
      })
    })
  }
  return tracks
}

/** Named after the video: "episode.ass", "episode.ja.srt". */
async function tracksIn(dir: string, path: string, kind: string, isWork: (file: string) => boolean): Promise<TrackFile[]> {
  const base = basename(path, extname(path))
  const names = (await readdir(dir)).filter((n) =>
    n.startsWith(`${base}.`) && FILES.includes(extname(n).toLowerCase()) && !isWork(join(dir, n)))
  const tracks = await Promise.all(names.map(async (n) => {
    try {
      const track = { id: `${kind}:${n}`, label: n.slice(base.length + 1), text: await readSubs(join(dir, n)) }
      // A damaged file throws here and not later, when it would stop the whole opening.
      readTrack(track)
      return track
    } catch { return null }
  }))
  return tracks.filter((t) => t !== null)
}

async function chosenTracks(path: string): Promise<TrackFile[]> {
  const { subsDir } = prefsOf(dirname(path))
  if (!subsDir) return []
  const work = workPath(path, path)
  return tracksIn(subsDir, path, 'subs', (f) => f === work)
}

export async function findTracks(path: string, p: Probe, onRecognize: () => void): Promise<{ tracks: TrackFile[]; source: string | null }> {
  const { languages, skipTitles } = settings().source
  const skip = new RegExp(skipTitles, 'i')
  const ofKind = (codecs: string[]): Stream[] => p.streams.filter((s) => s.codec_type === 'subtitle' && codecs.includes(s.codec_name ?? ''))
  const text = await shared(`text ${path}`, () => textTracks(path, ofKind(TEXT_CODECS)))
  const files = await tracksIn(dirname(path), path, 'file', (f) => f.endsWith(settings().files.workSuffix))
  const chosen = await chosenTracks(path).catch((e: Error) => { sendToPage('settingsError', `Не вдалося прочитати папку із субтитрами: ${e.message}`); return [] })
  const images = await shared(`image ${path}`, () => imageTracks(path, ofKind([IMAGE_CODEC]), onRecognize))
    .catch((e: Error) => { sendToPage('settingsError', e.message); return [] })
  const isPreferred = (t: TrackFile): boolean => {
    const s = p.streams.find((x) => streamId(x) === t.id)
    return languages.includes(s?.tags?.language ?? '') && !(skipTitles && skip.test(s?.tags?.title ?? ''))
  }
  const tracks = [...chosen, ...text, ...files, ...images]
  // The user chose the folder on purpose. Real text is better than recognized text.
  const source = chosen[0] ?? text.find(isPreferred) ?? text[0] ?? files[0] ?? images.find(isPreferred) ?? images[0]
  return { tracks, source: source?.id ?? null }
}

export async function openTrack(path: string): Promise<TrackFile> {
  return { id: `added:${resolve(path)}`, label: basename(path), path, text: await readSubs(path) }
}
