import { expect, test } from 'vitest'
import { type Probe, sourceQuality } from '../src/main/ffmpeg'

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
