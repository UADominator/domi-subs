import { expect, test } from 'vitest'
import { matrixOf, type Probe, sourceQuality } from '../src/main/ffmpeg'

const withTags = (tags: Record<string, string>, isFromMkvmerge = false): Probe => ({
  isFromMkvmerge, duration: 60_000, size: 11_175_000, bitrate: 1_490_000, fps: 24, chapters: [],
  streams: [{ index: 0, codec_type: 'video', codec_name: 'hevc', tags }]
})

test('the bitrate tag of the source does not count after ffmpeg encodes the video again', () => {
  expect(sourceQuality(withTags({ BPS: '1300000' }))).toMatchObject({ bitrate: 1_300_000, isWholeFile: false })
  for (const BPS of ['8000000', '1000000']) {
    expect(sourceQuality(withTags({ BPS, ENCODER: 'Lavc62.11.100 libx265' }))).toMatchObject({ bitrate: 1_490_000, isWholeFile: true })
  }
})

test('the bitrate tag counts when mkvmerge writes it after ffmpeg encodes the video', () => {
  expect(sourceQuality(withTags({ BPS: '1300000', ENCODER: 'Lavc62.11.100 libx265' }, true))).toMatchObject({ bitrate: 1_300_000, isWholeFile: false })
})

test('a cropped 720p video without a matrix is HD', () => {
  const p = withTags({})
  expect(matrixOf({ ...p, streams: [{ ...p.streams[0], width: 1280, height: 536 }] })).toBe('TV.709')
})

test.each([
  ['bt709', 480, 'TV.709'], ['smpte170m', 1080, 'TV.601'], ['bt470bg', 576, 'TV.601'],
  [undefined, 576, 'TV.601'], [undefined, 720, 'TV.709'], ['unknown', 1080, 'TV.709']
])('a video with the matrix %s and the height %i gives %s', (color_space, height, matrix) => {
  const p = withTags({})
  expect(matrixOf({ ...p, streams: [{ ...p.streams[0], color_space, height }] })).toBe(matrix)
})
