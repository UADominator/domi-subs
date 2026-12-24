import { readFontNames } from '../../../shared/fontNames'
import { createStore } from './store'

declare global { interface Window { queryLocalFonts(): Promise<{ family: string }[]> } }

/** From Windows and from the open video. */
export const fonts = createStore<{ local: string[]; video: string[] }>({ local: [], video: [] })

export async function loadLocalFonts(): Promise<void> {
  if (fonts.get().local.length) return
  const local = new Set((await window.queryLocalFonts()).map((f) => f.family))
  fonts.set({ local: [...local].sort((a, b) => a.localeCompare(b)) })
}

let faces: FontFace[] = []
let lastLoad = 0

/** The page does not know the fonts inside the video: registers them under all their names. */
export async function loadVideoFonts(urls: string[]): Promise<void> {
  const load = ++lastLoad
  const files = await Promise.all(urls.map(async (url) => (await fetch(url)).arrayBuffer()))
  if (load !== lastLoad) return
  faces.forEach((f) => document.fonts.delete(f))
  faces = []
  const families: string[] = []
  for (const data of files) {
    const font = readFontNames(data)
    if (!font?.names.length) continue
    families.push(font.names[0])
    for (const name of font.names) {
      const face = new FontFace(name, data, { weight: font.bold ? '700' : '400', style: font.italic ? 'italic' : 'normal' })
      document.fonts.add(face)
      faces.push(face)
    }
  }
  fonts.set({ video: [...new Set(families)].sort((a, b) => a.localeCompare(b)) })
}
