import type { ChildProcess } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { app } from 'electron'
import type { ExportOptions } from '../shared/api'
import type { Encoder } from '../shared/settings'
import { ffmpeg, type OnProgress, type Probe, probe, videoStream } from './ffmpeg'
import { fonts } from './media'
import { settings } from './settings'

const NVENC = ['-preset', 'p6', '-rc', 'vbr', '-b:v', '0']
const ENCODER_ARGS: Record<Encoder, (quality: string) => string[]> = {
  h264_nvenc: (q) => ['-c:v', 'h264_nvenc', ...NVENC, '-cq', q, '-pix_fmt', 'yuv420p'],
  hevc_nvenc: (q) => ['-c:v', 'hevc_nvenc', ...NVENC, '-cq', q, '-pix_fmt', 'p010le', '-tag:v', 'hvc1'],
  libx264: (q) => ['-c:v', 'libx264', '-preset', 'medium', '-crf', q, '-pix_fmt', 'yuv420p']
}

let job: ChildProcess | null = null
let running = false
let cancelled = false
let end: Promise<void> = Promise.resolve()
/** Waits until the current export has cleaned up. */
export const exportEnd = (): Promise<void> => end

function burnArgs(o: ExportOptions, videoIndex: number): string[] {
  return ['-i', o.video, '-map', `0:${videoIndex}`, '-map', '0:a:0?', '-vf', 'ass=subs.ass:fontsdir=fonts',
    ...ENCODER_ARGS[o.encoder](String(o.quality)), '-c:a', 'aac', '-b:a', settings().export.audioBitrate, '-movflags', '+faststart']
}

/** Matroska has no place for data tracks, for example the chapters of an MP4. */
const MKV_TYPES = ['video', 'audio', 'subtitle', 'attachment']

function muxArgs(o: ExportOptions, p: Probe): string[] {
  const { trackLanguage, trackTitle } = settings().export
  const streams = p.streams.filter((s) => MKV_TYPES.includes(s.codec_type))
  // The new track is the first subtitle. The text subtitles of MP4 need another format.
  const converted = streams.filter((s) => s.codec_type === 'subtitle')
    .flatMap((s, i) => (s.codec_name === 'mov_text' ? [`-c:s:${i + 1}`, 'srt'] : []))
  return ['-i', o.video, '-i', 'subs.ass', '-map', '1:0', ...streams.flatMap((s) => ['-map', `0:${s.index}`]), '-c', 'copy', ...converted, '-disposition:s', '0',
    '-metadata:s:s:0', `language=${trackLanguage}`, '-metadata:s:s:0', `title=${trackTitle}`, '-disposition:s:0', 'default']
}

/** False when the user cancelled. */
export async function exportVideo(o: ExportOptions, out: string, onProgress: OnProgress): Promise<boolean> {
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
    await writeFile(join(dir, 'subs.ass'), o.ass, 'utf8')
    await mkdir(join(dir, 'fonts'))
    for (const f of await fonts(o.video, p)) await copyFile(f, join(dir, 'fonts', basename(f)))
    const args = o.mode === 'burn' ? burnArgs(o, videoStream(p).index) : muxArgs(o, p)
    await ffmpeg([...args, part], {
      cwd: dir, duration: p.duration, onProgress, onStart: (child) => { job = child; if (cancelled) child.kill() }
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
