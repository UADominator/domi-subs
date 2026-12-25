import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ColorOptions, FrameOptions } from '../shared/api'
import { ffmpeg, matrixOf, probe, videoStream } from './ffmpeg'
import { fonts } from './media'
import { servedFile } from './protocol'
import { cacheDir } from './storage'

let last = 0

/** Seconds, mid-millisecond: ffmpeg rounds times down. */
const momentOf = (time: number): number => (Math.floor(time) + 0.5) / 1000
/** From the keyframe before: only the decoder knows where the frame began. */
const inputAt = (video: string, at: number): string[] => ['-copyts', '-start_at_zero', '-noaccurate_seek', '-ss', String(at), '-i', video]
/** The frame on the screen at this moment, however long it lasts. Its time becomes this moment. */
const pickAt = (at: number): string => `fps=1000:start_time=${at}:round=down`
const ONE_FRAME = ['-frames:v', '1', '-fps_mode', 'passthrough']
const NO_PICTURE = 'The video has no picture at this time'

/** Pixels each way from the point. */
const SAMPLE = 2

const SCALE_MATRIX: Record<string, string> = { 601: 'bt601', 709: 'bt709', '240M': 'smpte240m', FCC: 'fcc' }

/** Median of a small square: ignores a noisy pixel. */
export async function readColors({ video, time, matrix, points }: ColorOptions): Promise<string[]> {
  const p = await probe(video)
  const { index, color_space: space = 'unknown' } = videoStream(p)
  const at = momentOf(time)
  // ffmpeg takes BT.601 for an unnamed matrix.
  const decoded = matrix ?? (space === 'unknown' ? matrixOf(p) : null)
  const input = decoded ? `in_color_matrix=${SCALE_MATRIX[decoded.slice(3)]}:${decoded.startsWith('PC') ? 'in_range=pc:' : ''}` : ''
  const ppm = await ffmpeg([
    ...inputAt(video, at), '-map', `0:${index}`, '-vf', `${pickAt(at)},scale=${input}flags=accurate_rnd+full_chroma_int,format=rgb24`,
    ...ONE_FRAME, '-c:v', 'ppm', '-f', 'image2pipe', 'pipe:1'
  ])
  // Not the stream size: ffmpeg crops and rotates as the file says.
  const header = /^P6\s(\d+) (\d+)\s255\s/.exec(ppm.toString('latin1', 0, 32))
  if (!header) throw new Error(NO_PICTURE)
  const [width, height] = [Number(header[1]), Number(header[2])]
  const rgb = ppm.subarray(header[0].length)
  return points.map(({ x, y }) => {
    const [cx, cy] = [Math.min(width - 1, Math.floor(x * width)), Math.min(height - 1, Math.floor(y * height))]
    const pixels: number[] = []
    for (let py = Math.max(0, cy - SAMPLE); py <= Math.min(height - 1, cy + SAMPLE); py++) {
      for (let px = Math.max(0, cx - SAMPLE); px <= Math.min(width - 1, cx + SAMPLE); px++) pixels.push((py * width + px) * 3)
    }
    const middle = (channel: number): number => pixels.map((i) => rgb[i + channel]).sort((a, b) => a - b)[pixels.length >> 1]
    return `#${[0, 1, 2].map((c) => middle(c).toString(16).padStart(2, '0')).join('').toUpperCase()}`
  })
}

/** Not from the player: the playhead of the user stays where it is. */
export async function readFrame({ video, time, width, height, ass, picture }: FrameOptions): Promise<string> {
  const p = await probe(video)
  const at = momentOf(time)
  const image = picture && servedFile(picture.url)
  if (picture && !image) throw new Error('The subtitle picture is gone')
  // Holds the fonts: the ass filter gets plain names, no Windows paths to escape.
  const cwd = await cacheDir(video)
  const subs = `frame-${process.pid}-${++last}.ass`
  try {
    if (ass !== null) {
      await fonts(video, p)
      await writeFile(join(cwd, subs), ass, 'utf8')
    }
    const burn = ass === null ? '' : `settb=1/10000,setpts=PTS+5,ass=${subs}:fontsdir=fonts,`
    const main = `[0:${videoStream(p).index}]${pickAt(at)},${burn}scale=${width}:${height},setsar=1`
    const filter = !picture ? main
      : `${main}[v];[1:v]scale=${Math.max(1, Math.round(picture.width))}:${Math.max(1, Math.round(picture.height))}[s];[v][s]overlay=${Math.round(picture.x)}:${Math.round(picture.y)}`
    const jpeg = await ffmpeg([
      ...inputAt(video, at), ...(image ? ['-i', image] : []), '-filter_complex', `${filter},format=yuvj420p[out]`, '-map', '[out]',
      ...ONE_FRAME, '-c:v', 'mjpeg', '-q:v', '3', '-f', 'image2pipe', 'pipe:1'
    ], { cwd })
    if (!jpeg.length) throw new Error(NO_PICTURE)
    return jpeg.toString('base64')
  } finally {
    await rm(join(cwd, subs), { force: true })
  }
}
