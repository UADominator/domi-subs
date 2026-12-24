import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FrameOptions } from '../shared/api'
import { ffmpeg, probe, videoStream } from './ffmpeg'
import { fonts } from './media'
import { servedFile } from './protocol'
import { cacheDir } from './storage'

let last = 0

/** Not from the player: the playhead of the user stays where it is. */
export async function readFrame({ video, time, width, height, ass, picture }: FrameOptions): Promise<string> {
  const p = await probe(video)
  // The middle of a millisecond: ffmpeg rounds times down.
  const at = (Math.floor(time) + 0.5) / 1000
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
    // The frame on the screen at this moment, however long it lasts. Its time becomes this moment.
    const pick = `fps=1000:start_time=${at}:round=down,`
    const burn = ass === null ? '' : `settb=1/10000,setpts=PTS+5,ass=${subs}:fontsdir=fonts,`
    const main = `[0:${videoStream(p).index}]${pick}${burn}scale=${width}:${height},setsar=1`
    const filter = !picture ? main
      : `${main}[v];[1:v]scale=${Math.max(1, Math.round(picture.width))}:${Math.max(1, Math.round(picture.height))}[s];[v][s]overlay=${Math.round(picture.x)}:${Math.round(picture.y)}`
    const jpeg = await ffmpeg([
      // From the keyframe before: only the decoder knows where the frame began.
      '-copyts', '-start_at_zero', '-noaccurate_seek', '-ss', String(at), '-i', video, ...(image ? ['-i', image] : []), '-filter_complex', `${filter},format=yuvj420p[out]`, '-map', '[out]',
      '-frames:v', '1', '-fps_mode', 'passthrough', '-c:v', 'mjpeg', '-q:v', '3', '-f', 'image2pipe', 'pipe:1'
    ], { cwd })
    if (!jpeg.length) throw new Error('The video has no picture at this time')
    return jpeg.toString('base64')
  } finally {
    await rm(join(cwd, subs), { force: true })
  }
}
