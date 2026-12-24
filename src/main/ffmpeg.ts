import { type ChildProcess, spawn } from 'node:child_process'
import type { Chapter } from '../shared/segments'

export type OnProgress = (percent: number) => void

export interface Stream {
  index: number
  codec_name?: string
  codec_type: string
  avg_frame_rate?: string
  width?: number
  height?: number
  tags?: Record<string, string>
  disposition?: Record<string, number>
}
export interface Probe { duration: number; fps: number; chapters: Chapter[]; streams: Stream[] }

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

export async function probe(path: string): Promise<Probe> {
  const raw = await run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-show_chapters', '-of', 'json', path])
  const json = JSON.parse(raw.toString())
  const streams: Stream[] = json.streams
  const [a, b] = (findVideo(streams)?.avg_frame_rate ?? '').split('/').map(Number)
  return {
    streams,
    duration: Number(json.format.duration) * 1000,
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
