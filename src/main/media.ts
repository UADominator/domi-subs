import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { ffmpeg, type OnProgress, type Probe, probe, videoStream } from './ffmpeg'
import { settings } from './settings'
import { cacheDir } from './storage'

const PEAKS_PER_SECOND = 100
const PEAK_RATE = 8000
/** What Chromium plays inside mp4. */
const VIDEO_OK = ['h264', 'hevc']
const AUDIO_OK = ['aac', 'opus', 'mp3', 'flac']
/** About 20 times faster than AAC. The preview copy is temporary, so its size matters less. */
const TO_FLAC = ['-map', '0:a:0?', '-c:a', 'flac', '-compression_level', '0', '-sample_fmt', 's16', '-ac', '2']
const TO_AAC = ['-map', '0:a:0?', '-c:a', 'aac', '-ac', '2', '-b:a', '160k']

/** Unfinished files. A second request waits for the same build. */
const builds = new Map<string, Promise<string>>()

function cached(file: string, build: (tmp: string) => Promise<unknown>): Promise<string> {
  const running = builds.get(file) ?? buildOnce(file, build).finally(() => builds.delete(file))
  builds.set(file, running)
  return running
}

/** A half-written file never gets the final name. */
async function buildOnce(file: string, build: (tmp: string) => Promise<unknown>): Promise<string> {
  if (existsSync(file)) return file
  const tmp = join(dirname(file), `part-${process.pid}-${basename(file)}`)
  try {
    await build(tmp)
    await rename(tmp, file)
  } finally {
    await rm(tmp, { force: true })
  }
  return file
}

/** An mp4, because Chromium cannot play some containers and sounds. The picture is copied when possible. */
export async function preview(path: string, p: Probe, onProgress: OnProgress): Promise<string> {
  const v = videoStream(p)
  const dir = await cacheDir(path)
  if (existsSync(join(dir, 'proxy.mp4'))) return join(dir, 'proxy.mp4')
  if (!VIDEO_OK.includes(v.codec_name ?? '')) return proxy(path, p, onProgress)
  const audio = p.streams.find((s) => s.codec_type === 'audio')?.codec_name ?? ''
  return cached(join(dir, 'remux.mp4'), (tmp) => ffmpeg([
    '-i', path, '-map', `0:${v.index}`, ...(AUDIO_OK.includes(audio) ? ['-map', '0:a:0', '-c:a', 'copy'] : TO_FLAC),
    '-c:v', 'copy', ...(v.codec_name === 'hevc' ? ['-tag:v', 'hvc1'] : []), '-map_chapters', '-1', tmp
  ], { duration: p.duration, onProgress }))
}

/** For a computer that cannot decode the source in the player. */
export async function proxy(path: string, p: Probe, onProgress: OnProgress): Promise<string> {
  const make = (tmp: string, encoder: string[]): Promise<Buffer> => ffmpeg([
    '-hwaccel', 'auto', '-i', path, '-map', `0:${videoStream(p).index}`, ...TO_AAC,
    '-vf', `scale=-2:${settings().preview.proxyHeight}`, '-pix_fmt', 'yuv420p', ...encoder, '-g', '24', '-map_chapters', '-1', tmp
  ], { duration: p.duration, onProgress })
  return cached(join(await cacheDir(path), 'proxy.mp4'), (tmp) =>
    make(tmp, ['-c:v', 'h264_nvenc', '-cq', '26'])
      .catch(() => make(tmp, ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24'])))
}

/** One byte per 10 ms: the loudest sample. Empty for a video without sound. */
export async function peaks(path: string): Promise<Uint8Array> {
  // Not "peaks.bin": old caches with that name ignore the start time of the sound.
  const file = await cached(join(await cacheDir(path), 'peaks-from-zero.bin'), async (tmp) => {
    if (!(await probe(path)).streams.some((s) => s.codec_type === 'audio')) { await writeFile(tmp, ''); return }
    // The sound can start later than the video: the filter fills this time with silence.
    const pcm = await ffmpeg(['-i', path, '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', String(PEAK_RATE), '-f', 's16le', 'pipe:1'])
    const samples = Math.floor(pcm.length / 2)
    const step = PEAK_RATE / PEAKS_PER_SECOND
    const loudest = new Uint8Array(Math.ceil(samples / step))
    for (let i = 0; i < samples; i++) {
      const level = Math.min(255, Math.abs(pcm.readInt16LE(i * 2)) >> 7)
      const at = Math.floor(i / step)
      if (level > loudest[at]) loudest[at] = level
    }
    await writeFile(tmp, loudest)
  })
  return new Uint8Array(await readFile(file))
}

/** The names inside the video are not trusted: the files get our own names. */
export async function fonts(path: string, p: Probe): Promise<string[]> {
  const dir = join(await cacheDir(path), 'fonts')
  if (!existsSync(dir)) {
    const tmp = `${dir}-part`
    await rm(tmp, { recursive: true, force: true })
    await mkdir(tmp)
    const dump = p.streams
      .filter((s) => s.codec_type === 'attachment' && /\.(ttf|otf|ttc)$/i.test(s.tags?.filename ?? ''))
      .flatMap((s) => [`-dump_attachment:${s.index}`, `${s.index}${extname(s.tags!.filename).toLowerCase()}`])
    if (dump.length) await ffmpeg([...dump, '-i', path, '-map', '0:v:0', '-t', '0', '-f', 'null', '-'], { cwd: tmp })
    await rename(tmp, dir)
  }
  return (await readdir(dir)).map((f) => join(dir, f))
}
