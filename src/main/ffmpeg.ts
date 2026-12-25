import { type ChildProcess, spawn } from 'node:child_process'
import { open } from 'node:fs/promises'
import type { SourceQuality } from '../shared/api'
import type { Matrix } from '../shared/document'
import type { Chapter } from '../shared/segments'

export type OnProgress = (percent: number) => void

export interface Stream {
  index: number
  codec_name?: string
  codec_type: string
  avg_frame_rate?: string
  width?: number
  height?: number
  pix_fmt?: string
  color_space?: string
  bit_rate?: string
  tags?: Record<string, string>
  disposition?: Record<string, number>
}
/** "bitrate" is for the whole file, in bits per second. */
export interface Probe { isFromMkvmerge: boolean; duration: number; size: number; bitrate: number; fps: number; chapters: Chapter[]; streams: Stream[] }

interface RunOptions { cwd?: string; duration?: number; onProgress?: OnProgress; onStart?: (p: ChildProcess) => void }

function run(command: string, args: string[], { cwd, duration, onProgress, onStart }: RunOptions = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(command, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    onStart?.(p)
    const out: Buffer[] = []
    let errors = ''
    p.stdout.on('data', (chunk: Buffer) => {
      if (!onProgress) { out.push(chunk); return }
      const us = /out_time_us=(\d+)/.exec(chunk.toString())
      if (us && duration) onProgress(Math.min(100, Number(us[1]) / duration / 10))
    })
    p.stderr.on('data', (chunk: Buffer) => { errors = (errors + chunk).slice(-4000) })
    p.on('error', (e) => reject(new Error(`Не вдалося запустити ${command}: ${e.message}`)))
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(errors.trim() || `Помилка ${command}, код ${code}`))))
  })
}

export const ffmpeg = (args: string[], options?: RunOptions): Promise<Buffer> =>
  run('ffmpeg', ['-v', 'error', '-y', ...(options?.onProgress ? ['-progress', 'pipe:1'] : []), ...args], options)

/** ffprobe cannot tell this: mkvmerge keeps the ENCODER tag of ffmpeg, and that tag hides the name of the muxer in the header. */
async function isFromMkvmerge(path: string): Promise<boolean> {
  const file = await open(path)
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(65536), 0, 65536, 0)
    return buffer.subarray(0, bytesRead).includes('libmatroska')
  } finally { await file.close() }
}

export async function probe(path: string): Promise<Probe> {
  const raw = await run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-show_chapters', '-of', 'json', path])
  const json = JSON.parse(raw.toString())
  const streams: Stream[] = json.streams
  const [a, b] = (findVideo(streams)?.avg_frame_rate ?? '').split('/').map(Number)
  return {
    streams,
    isFromMkvmerge: await isFromMkvmerge(path),
    duration: Number(json.format.duration) * 1000,
    size: Number(json.format.size),
    bitrate: Number(json.format.bit_rate),
    fps: a && b ? a / b : 24000 / 1001,
    chapters: (json.chapters ?? []).map((c: { start_time: string; end_time: string; tags?: { title?: string } }) => ({
      title: c.tags?.title ?? '', start: Number(c.start_time) * 1000, end: Number(c.end_time) * 1000
    }))
  }
}

const findVideo = (streams: Stream[]): Stream | undefined =>
  streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic && s.codec_name !== 'mjpeg')

export function videoStream(p: Probe): Stream {
  const v = findVideo(p.streams)
  if (!v) throw new Error('У файлі немає відеодоріжки')
  return v
}

const SD_HEIGHT = 576
const HD_WIDTH = 1280

/** Unnamed matrix: a guess by the size, as players do. */
export function matrixOf(p: Probe): Matrix {
  const { color_space: space = '', width = 0, height = 0 } = videoStream(p)
  if (space === 'bt709') return 'TV.709'
  return ['smpte170m', 'bt470bg'].includes(space) || (width < HD_WIDTH && height <= SD_HEIGHT) ? 'TV.601' : 'TV.709'
}

export function sourceQuality(p: Probe): SourceQuality {
  const v = videoStream(p)
  // Matroska has the bitrate only in the tags of mkvmerge, and some files do not have it at all.
  // ffmpeg copies these tags from the source when it encodes, and then they are wrong. It adds ENCODER to such a stream.
  // mkvmerge keeps ENCODER but writes new bitrate tags.
  const tags = !p.isFromMkvmerge && v.tags?.ENCODER?.startsWith('Lavc') ? undefined : v.tags
  const own = Number(v.bit_rate ?? tags?.BPS ?? tags?.['BPS-eng'])
  return {
    codec: v.codec_name ?? '', width: v.width ?? 0, height: v.height ?? 0, bits: Number(/p(10|12)[lb]e$/.exec(v.pix_fmt ?? '')?.[1] ?? 8),
    bitrate: own || p.bitrate, isWholeFile: !own, size: p.size
  }
}
