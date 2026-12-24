import { inflateSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { readPgs, toColorPng } from '../src/main/pgs'
import { asOriginal, parseAss } from '../src/shared/document'
import { originalPictures, pictureView, readTrack } from '../src/shared/tracks'
import { ass } from './helpers'

const u16 = (n: number): number[] => [n >> 8, n & 255]
const segment = (ms: number, type: number, body: number[]): Buffer => {
  const head = Buffer.alloc(13)
  head.write('PG')
  head.writeUInt32BE(ms * 90, 2)
  head[10] = type
  head.writeUInt16BE(body.length, 11)
  return Buffer.concat([head, Buffer.from(body)])
}
const composition = (places: number[], state = 0x80): number[] => [...u16(1920), ...u16(1080), 0x10, 0, 0, state, 0, 0, places.length && 1, ...places]
/** Two pixels of colour 1 at 100, 900. */
const sup = (palette: number[]): Buffer => Buffer.concat([
  segment(1000, 0x16, composition([...u16(0), 0, 0, ...u16(100), ...u16(900)])),
  segment(1000, 0x14, [0, 0, 1, ...palette]),
  segment(1000, 0x15, [...u16(0), 0, 0xc0, 0, 0, 10, ...u16(2), ...u16(1), 1, 1, 0, 0]),
  segment(1000, 0x80, []),
  segment(3000, 0x16, composition([])),
  segment(3000, 0x80, [])
])

function chunks(png: Buffer): Record<string, Buffer> {
  const found: Record<string, Buffer> = {}
  for (let i = 8; i < png.length;) {
    const length = png.readUInt32BE(i)
    found[png.toString('latin1', i + 4, i + 8)] = png.subarray(i + 8, i + 8 + length)
    i += length + 12
  }
  return found
}

test('a disc picture keeps its colour, transparency and place', () => {
  // Pure red in BT.709, limited range: Y 63, Cr 240, Cb 102.
  const [picture] = readPgs(sup([63, 240, 102, 200]))
  expect(picture).toMatchObject({ start: 1000, end: 3000, x: 80, y: 880, width: 42, height: 41, screenWidth: 1920, screenHeight: 1080 })
  const { PLTE, tRNS, IDAT } = chunks(toColorPng(picture))
  expect(PLTE[3]).toBeGreaterThan(250)
  expect(Math.max(PLTE[4], PLTE[5])).toBeLessThan(5)
  expect([tRNS[1], tRNS[255]]).toEqual([200, 0])
  const rows = inflateSync(IDAT)
  const at = 20 * 43 + 1 + 20
  expect([...rows.subarray(at - 1, at + 3)]).toEqual([255, 1, 1, 255])
})

test('the original shows the pictures only when it was read from them', () => {
  const picture = { start: 1000, end: 3000, url: '', colorUrl: '', x: 0, y: 0, width: 1, height: 1, screenWidth: 1920, screenHeight: 1080 }
  const text = ass('Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Hello')
  const track = readTrack({ id: 'stream:2', label: '', text, pictures: [picture] })
  const own = asOriginal(parseAss(text))
  const other = asOriginal(parseAss(ass('Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Bye')))
  expect(originalPictures([track], own, 'stream:2')).toEqual([picture])
  expect(originalPictures([track], other, 'stream:2')).toEqual([])
  expect(originalPictures([track], { ...other, track: 'stream:2' }, null)).toEqual([picture])
})

test('one shared line or an original without text does not make a file the source of the pictures', () => {
  const picture = { start: 1000, end: 3000, url: '', colorUrl: '', x: 0, y: 0, width: 1, height: 1, screenWidth: 1920, screenHeight: 1080 }
  const lines = (...texts: string[]) => ass(texts.map((t, i) => `Dialogue: 0,0:00:0${i * 2 + 1}.00,0:00:0${i * 2 + 2}.00,Default,,0,0,0,,${t}`).join('\n'))
  const track = readTrack({ id: 'stream:2', label: '', text: lines('What?', 'I see.', 'Go home.'), pictures: [picture] })
  const shown = (...texts: string[]) => originalPictures([track], asOriginal(parseAss(lines(...texts))), 'stream:2')
  expect(shown('What?', 'I get it.', 'Leave.')).toEqual([])
  expect(shown('Huh?', 'I get it.', 'Leave.', '{\\an8}')).toEqual([])
  expect(shown('What?', 'I see.', 'Corrected.')).toEqual([picture])
})

/** The place of the letters on the video, from 0 to 1. The image has an empty margin of 20 pixels. */
function placeOn(videoWidth: number, videoHeight: number, screenWidth: number, screenHeight: number, x: number, y: number, width: number, height: number) {
  const { view, image } = pictureView({ x: x - 20, y: y - 20, width: width + 40, height: height + 40, screenWidth, screenHeight }, videoWidth, videoHeight)
  expect(view.width / view.height).toBeCloseTo(videoWidth / videoHeight)
  const marginX = (image.width * 20) / (width + 40)
  const marginY = (image.height * 20) / (height + 40)
  return {
    left: (image.x + marginX - view.x) / view.width, right: (image.x + image.width - marginX - view.x) / view.width,
    top: (image.y + marginY - view.y) / view.height, bottom: (image.y + image.height - marginY - view.y) / view.height
  }
}

test('a picture keeps its place on a video without the side bars of the disc', () => {
  const place = placeOn(1440, 1080, 1920, 1080, 860, 950, 200, 60)
  expect(place.top).toBeCloseTo(950 / 1080)
  expect(place.left).toBeCloseTo((860 - 240) / 1440)
  expect(place.right).toBeCloseTo((1060 - 240) / 1440)
})

test('a picture stretches with an anamorphic video', () => {
  for (const [width, height, screenHeight] of [[854, 480, 480], [640, 480, 480], [1024, 576, 576]]) {
    const place = placeOn(width, height, 720, screenHeight, 180, 410, 360, 50)
    expect(place.top).toBeCloseTo(410 / screenHeight, 2)
    expect(place.bottom).toBeCloseTo(460 / screenHeight, 2)
    expect(place.left).toBeCloseTo(0.25, 2)
    expect(place.right).toBeCloseTo(0.75, 2)
  }
})

test('a picture from the black bars moves onto the video', () => {
  const low = placeOn(1920, 800, 1920, 1080, 860, 950, 200, 60)
  expect(low.bottom).toBeCloseTo(1)
  expect(low.bottom - low.top).toBeCloseTo(60 / 800)
  expect(placeOn(1920, 800, 1920, 1080, 860, 40, 200, 60).top).toBeCloseTo(0)
  // Text in both bars is higher than the video.
  expect(placeOn(1920, 800, 1920, 1080, 860, 40, 200, 1000)).toMatchObject({ top: expect.closeTo(0), bottom: expect.closeTo(1) })
  expect(placeOn(1920, 800, 1920, 1080, 860, 870, 200, 60).top).toBeCloseTo((870 - 140) / 800)
})

test('the disc can show only a part of an object', () => {
  const place = (crop: number[]): number[] => composition([...u16(0), 0, 0x80, ...u16(100), ...u16(900), ...crop.flatMap(u16)], 0x80)
  const object = segment(1000, 0x15, [...u16(0), 0, 0xc0, 0, 0, 10, ...u16(3), ...u16(1), 1, 2, 3, 0, 0])
  const palette = segment(1000, 0x14, [0, 0, 1, 200, 128, 128, 255, 2, 200, 128, 128, 255, 3, 200, 128, 128, 255])
  const start = (crop: number[]): Buffer[] => [segment(1000, 0x16, place(crop)), palette, object, segment(1000, 0x80, [])]
  const end = [segment(3000, 0x16, composition([])), segment(3000, 0x80, [])]
  const row = (file: Buffer[]): number[] => {
    const pictures = readPgs(Buffer.concat(file))
    expect(pictures).toHaveLength(1)
    const at = 20 * (pictures[0].width + 1) + 1 + 20
    return [...inflateSync(chunks(toColorPng(pictures[0])).IDAT).subarray(at, at + 3)]
  }
  expect(row([...start([1, 0, 1, 1]), ...end])).toEqual([2, 255, 255])
  // A line that opens step by step.
  const step = place([0, 0, 3, 1])
  step[7] = 0
  expect(row([...start([0, 0, 1, 1]), segment(1100, 0x16, step), segment(1100, 0x80, []), ...end])).toEqual([1, 2, 3])
})

/** An object of 600x200 at 660, 960: colour 1 in the top half and colour 2 in the bottom half. */
function tallObject(crops: { ms: number; crop: number[] }[]): Buffer {
  const row = (color: number): number[] => [0, 0xc0 | (600 >> 8), 600 & 255, color, 0, 0]
  const rows = Array.from({ length: 200 }, (_, i) => row(i < 100 ? 1 : 2)).flat()
  return Buffer.concat([
    ...crops.flatMap(({ ms, crop }, i) => [
      segment(ms, 0x16, composition([...u16(0), 0, 0x80, ...u16(660), ...u16(960), ...crop.flatMap(u16)], i ? 0 : 0x80)),
      ...(i ? [] : [segment(ms, 0x14, [0, 0, 1, 200, 128, 128, 255, 2, 200, 128, 128, 255]), segment(ms, 0x15, [...u16(0), 0, 0xc0, 0, 0, 0, ...u16(600), ...u16(200), ...rows])]),
      segment(ms, 0x80, [])
    ]),
    segment(3000, 0x16, composition([])), segment(3000, 0x80, [])
  ])
}

test('the hidden part of an object does not move the picture', () => {
  const [picture] = readPgs(tallObject([{ ms: 1000, crop: [0, 0, 600, 60] }]))
  expect(picture).toMatchObject({ x: 640, y: 940, width: 640, height: 100 })
  const { image } = pictureView(picture, 1920, 1080)
  expect(image).toMatchObject({ x: 640, y: 940, width: 640, height: 100 })
  // The box grows with a line that opens step by step.
  const [opened, ...rest] = readPgs(tallObject([{ ms: 1000, crop: [0, 0, 200, 60] }, { ms: 1100, crop: [0, 0, 600, 60] }]))
  expect(rest).toEqual([])
  expect(opened).toMatchObject({ start: 1000, end: 3000, width: 640, height: 100 })
  expect(opened.pixels).toHaveLength(640 * 100)
})

test('another part of the same object is another picture', () => {
  const pictures = readPgs(tallObject([{ ms: 1000, crop: [0, 0, 600, 60] }, { ms: 2000, crop: [0, 100, 600, 60] }]))
  expect(pictures).toMatchObject([{ start: 1000, end: 2000 }, { start: 2000, end: 3000 }])
  expect(pictures.map((p) => inflateSync(chunks(toColorPng(p)).IDAT)[20 * (p.width + 1) + 1 + 20])).toEqual([1, 2])
})

test('a crop with another origin is another picture, also inside the first crop', () => {
  const firstPixels = (crops: number[][]): number[] => {
    const pictures = readPgs(tallObject(crops.map((crop, i) => ({ ms: 1000 * (i + 1), crop }))))
    expect(pictures).toMatchObject([{ start: 1000, end: 2000 }, { start: 2000, end: 3000 }])
    return pictures.map((p) => inflateSync(chunks(toColorPng(p)).IDAT)[20 * (p.width + 1) + 1 + 20])
  }
  expect(firstPixels([[0, 0, 600, 200], [0, 100, 600, 60]])).toEqual([1, 2])
  expect(firstPixels([[0, 100, 600, 60], [0, 0, 600, 200]])).toEqual([2, 1])
})
