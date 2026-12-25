import type { ChildProcess } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { app } from 'electron'
import type { ClipOptions, ExportOptions } from '../shared/api'
import type { Encoder } from '../shared/settings'
import { ffmpeg, type OnProgress, type Probe, probe, videoStream } from './ffmpeg'
import { fonts } from './media'
import { settings } from './settings'

const NVENC = ['-preset', 'p6', '-rc', 'vbr', '-b:v', '0']
const ENCODER_ARGS: Record<Encoder, (quality: string) => string[]> = {
  h264_nvenc: (q) => ['-c:v', 'h264_nvenc', ...NVENC, '-cq', q, '-pix_fmt', 'yuv420p'],
  hevc_nvenc: (q) => ['-c:v', 'hevc_nvenc', ...NVENC, '-cq', q, '-pix_fmt', 'p010le', '-tag:v', 'hvc1'],
  libx264: (q) => ['-c:v', 'libx264', '-preset', 'medium', '-crf', q, '-pix_fmt', 'yuv420p'],
  // x265 has its own log: without the parameter it hides the error text of ffmpeg.
  libx265: (q) => ['-c:v', 'libx265', '-preset', 'medium', '-crf', q, '-pix_fmt', 'yuv420p10le', '-tag:v', 'hvc1', '-x265-params', 'log-level=error']
}

let job: ChildProcess | null = null
let running = false
let cancelled = false
export const isExporting = (): boolean => running
let end: Promise<void> = Promise.resolve()
/** Waits until the current export has cleaned up. */
export const exportEnd = (): Promise<void> => end

const BURN = 'ass=subs.ass:fontsdir=fonts'
const encodeArgs = (o: { encoder: Encoder; quality: number }): string[] =>
  [...ENCODER_ARGS[o.encoder](String(o.quality)), '-c:a', 'aac', '-b:a', settings().export.audioBitrate, '-movflags', '+faststart']

function burnArgs(o: ExportOptions, videoIndex: number): string[] {
  return ['-i', o.video, '-map', `0:${videoIndex}`, '-map', '0:a:0?', '-vf', BURN, ...encodeArgs(o)]
}

function clipArgs(o: ClipOptions, videoIndex: number): string[] {
  const from = o.start / 1000
  // After a seek the times begin at zero, but the subtitles have the times of the episode.
  const picture = o.ass === null ? 'null' : `setpts=PTS+${from}/TB,${BURN},setpts=PTS-${from}/TB`
  const filter = o.vertical
    ? `split[a][b];[a]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,gblur=sigma=30[back];[b]${picture},scale=1080:round(540/dar)*2[front];[back][front]overlay=(W-w)/2:(H-h)/2,setsar=1`
    : picture
  return ['-ss', String(from), '-t', String((o.end - o.start) / 1000), '-i', o.video, '-map', `0:${videoIndex}`, '-map', '0:a:0?', '-map_chapters', '-1',
    '-vf', filter, ...encodeArgs(o), '-ac', '2']
}

/** Matroska has no place for data tracks, for example the chapters of an MP4. */
const MKV_TYPES = ['video', 'audio', 'subtitle', 'attachment']

function muxArgs(o: ExportOptions, p: Probe): string[] {
  const { trackLanguage, trackTitle } = settings().export
  const streams = p.streams.filter((s) => MKV_TYPES.includes(s.codec_type) && !(o.dropOthers && s.codec_type === 'subtitle'))
  // The new track is the first subtitle. The text subtitles of MP4 need another format.
  const converted = streams.filter((s) => s.codec_type === 'subtitle')
    .flatMap((s, i) => (s.codec_name === 'mov_text' ? [`-c:s:${i + 1}`, 'srt'] : []))
  return ['-i', o.video, '-i', 'subs.ass', '-map', '1:0', ...streams.flatMap((s) => ['-map', `0:${s.index}`]), '-c', 'copy', ...converted, '-disposition:s', '0',
    '-metadata:s:s:0', `language=${trackLanguage}`, '-metadata:s:s:0', `title=${trackTitle}`, '-disposition:s:0', 'default']
}

export const exportVideo = (o: ExportOptions, out: string, onProgress: OnProgress): Promise<boolean> =>
  encode(o, out, onProgress, (p) => (o.mode === 'burn' ? burnArgs(o, videoStream(p).index) : muxArgs(o, p)))
export const exportClip = (o: ClipOptions, out: string, onProgress: OnProgress): Promise<boolean> =>
  encode(o, out, onProgress, (p) => clipArgs(o, videoStream(p).index), o.end - o.start)

/** False when the user cancelled. */
async function encode(
  o: { video: string; ass: string | null }, out: string, onProgress: OnProgress, argsFor: (p: Probe) => string[], duration?: number
): Promise<boolean> {
  if (running) throw new Error('Експорт уже виконується')
  if (resolve(out).toLowerCase() === resolve(o.video).toLowerCase()) throw new Error('Не можна замінити вихідне відео. Виберіть іншу назву.')
  running = true
  cancelled = false
  let finish = (): void => {}
  end = new Promise((r) => { finish = r })
  let dir = ''
  let isReady = false
  // The time keeps a finished video from an earlier export, which can still have its temporary name.
  const part = join(dirname(out), `part-${process.pid}-${Date.now()}-${basename(out)}`)
  try {
    // The ass filter has its own escaping for Windows paths: ffmpeg runs in this folder with plain names.
    dir = await mkdtemp(join(app.getPath('userData'), 'export-'))
    const p = await probe(o.video)
    if (o.ass !== null) {
      await writeFile(join(dir, 'subs.ass'), o.ass, 'utf8')
      await mkdir(join(dir, 'fonts'))
      for (const f of await fonts(o.video, p)) await copyFile(f, join(dir, 'fonts', basename(f)))
    }
    await ffmpeg([...argsFor(p), part], {
      cwd: dir, duration: duration ?? p.duration, onProgress, onStart: (child) => { job = child; if (cancelled) child.kill() }
    })
    isReady = true
    await rename(part, out).catch(() => {
      throw new Error(`Не вдалося записати «${basename(out)}». Можливо, файл відкрито в іншій програмі. Готове відео збережено як «${basename(part)}».`)
    })
    return true
  } catch (e) {
    if (cancelled && !isReady) return false
    throw e
  } finally {
    job = null
    running = false
    try {
      if (!isReady) await rm(part, { force: true })
      if (dir) await rm(dir, { recursive: true, force: true })
    } finally {
      finish()
    }
  }
}

export function cancelExport(): void {
  cancelled = true
  job?.kill()
}
