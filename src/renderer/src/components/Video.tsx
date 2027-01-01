import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import JASSUB from 'jassub'
import fallbackFont from 'jassub/dist/default.woff2?url'
import { Captions, Eye, FolderOpen, Maximize, Minimize, Palette, Pause, Play, Repeat, SkipBack, SkipForward, StepBack, StepForward, TextSelect, Volume2, VolumeX } from 'lucide-react'
import { type Doc, parseAss, subtitlesFor } from '../../../shared/document'
import { formatTime } from '../../../shared/time'
import { originalPictures } from '../../../shared/tracks'
import { COMMANDS, hint, setMode } from '../state/commands'
import { addCaught, editor } from '../state/editor'
import { loadVideoFonts } from '../state/fonts'
import { isTabOpen, layout, type PlayMode } from '../state/layout'
import { attempt, fail, notify } from '../state/notice'
import { player } from '../state/player'
import { preview } from '../state/preview'
import { project, withVideoMatrix } from '../state/project'
import { PictureSubtitles } from './PictureSubtitles'
import { SignOverlay } from './SignOverlay'
import { IconButton, Menu, MenuItem } from './ui'

const REDRAW_DELAY_MS = 120
/** A Windows font loads after the first drawing, and a paused video does not draw again by itself. */
const FONT_DELAY_MS = 600
/** In full screen, the buttons and the pointer hide when the mouse rests. */
const HIDE_DELAY_MS = 2500
const MODES: Record<PlayMode, string> = { free: 'Продовжити', stop: 'Зупинити', loop: 'Повторювати' }

/** libass, the same renderer that the export uses. While it is busy, only the newest text waits. */
class Screen {
  private readonly renderer: JASSUB
  private next: string | null = null
  private isBusy = false
  private isClosed = false

  constructor(private readonly video: HTMLVideoElement, content: string, fonts: string[]) {
    // The fallback font has Cyrillic: without it the first drawing shows empty boxes.
    this.renderer = new JASSUB({ video, subContent: content, fonts: [...fonts, fallbackFont], queryFonts: 'local' })
    this.renderer.ready.then(this.redraw, fail)
    video.addEventListener('loadeddata', this.redraw)
  }

  private readonly redraw = (): void => { if (!this.isClosed) this.draw().catch(fail) }

  /** jassub draws nothing before its first video frame, and a paused video may never send one. */
  private async draw(): Promise<void> {
    await this.renderer.ready
    const { videoWidth: width, videoHeight: height, currentTime: mediaTime } = this.video
    if (this.renderer._lastDemandTime || !width) await this.renderer.resize(true)
    else await this.renderer.manualRender({ mediaTime, expectedDisplayTime: 0, width, height }, true)
  }

  async show(content: string): Promise<void> {
    this.next = content
    if (this.isBusy) return
    this.isBusy = true
    try {
      await this.renderer.ready
      while (this.next !== null && !this.isClosed) {
        const text = this.next
        this.next = null
        await this.renderer.renderer.setTrack(text)
        await this.draw()
      }
      setTimeout(this.redraw, FONT_DELAY_MS)
    } finally {
      this.isBusy = false
    }
  }

  close(): void {
    this.isClosed = true
    this.video.removeEventListener('loadeddata', this.redraw)
    void this.renderer.destroy()
  }
}

function useSubtitles(video: React.RefObject<HTMLVideoElement | null>, url: string | null, original: boolean, overlay: Doc | null, hidden: boolean): void {
  const { doc: translation } = editor.use()
  const doc = overlay ?? translation
  const textOf = (d: Doc): string => subtitlesFor(hidden ? { ...d, lines: [] } : d, original)
  const { doc: draft } = preview.use()
  const screen = useRef<Screen | null>(null)

  useEffect(() => {
    if (!url || !video.current) return
    const next = new Screen(video.current, textOf(overlay ?? editor.get().doc), project.get().video?.fontUrls ?? [])
    screen.current = next
    return () => { screen.current = null; next.close() }
  }, [url])
  useEffect(() => {
    if (draft && !overlay) { screen.current?.show(textOf(draft)).catch(fail); return }
    const timer = setTimeout(() => screen.current?.show(textOf(doc)).catch(fail), REDRAW_DELAY_MS)
    return () => clearTimeout(timer)
  }, [doc, draft, original, hidden])
}

/** Other subtitles on the video, only for viewing. */
interface Overlay { id: string; label: string; doc: Doc }

function OverlayMenu({ overlay, onChange }: { overlay: Overlay | null; onChange: (overlay: Overlay | null) => void }) {
  const { tracks, video } = project.use()
  /** Picked here. They stay in the menu while this episode is open. */
  const [files, setFiles] = useState<Overlay[]>([])
  useEffect(() => setFiles([]), [video])
  const pick = attempt(async () => {
    const path = await window.api.pick('track', video?.path)
    if (!path) return
    const { id, label, text } = await window.api.openTrack(path)
    if (project.get().video !== video) return
    const file = { id: `overlay:${id}`, label, doc: withVideoMatrix(parseAss(text), video) }
    setFiles((old) => [...old.filter((f) => f.id !== file.id), file])
    onChange(file)
  })
  const item = (id: string, label: string, choose: () => Overlay | null) => (
    <button key={id} className={`item ${id === (overlay?.id ?? '') ? 'on' : ''}`} aria-pressed={id === (overlay?.id ?? '')} onClick={attempt(() => onChange(choose()))}>
      <span className="title">{label}</span>
    </button>
  )
  return (
    <Menu icon={Captions} label="Субтитри на відео" text={overlay ? 'Інші субтитри' : undefined}>
      <small className="caption">Субтитри на відео</small>
      {item('', 'Мій переклад', () => null)}
      {tracks.map((t) => item(t.id, t.label, () => ({ id: t.id, label: t.label, doc: withVideoMatrix(parseAss(t.source), video) })))}
      {files.map((f) => item(f.id, f.label, () => f))}
      <hr />
      <MenuItem icon={FolderOpen} disabled={!video} onClick={pick}>Вибрати файл субтитрів…</MenuItem>
    </Menu>
  )
}

function Clock() {
  const { video } = project.use()
  const text = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let frame = 0
    const tick = (): void => {
      if (text.current) text.current.textContent = formatTime(player.time())
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [])
  return <span className="clock"><span ref={text} />{video && <small> / {formatTime(video.duration).slice(0, -3)}</small>}</span>
}

function PlayModeMenu() {
  const { playMode, follow } = layout.use()
  return (
    <Menu icon={Repeat} label="Дія в кінці рядка" text={playMode === 'free' ? undefined : MODES[playMode]}>
      <small className="caption">У кінці рядка</small>
      {(Object.keys(MODES) as PlayMode[]).map((m) => (
        <button key={m} className={`item ${m === playMode ? 'on' : ''}`} aria-pressed={m === playMode} onClick={() => setMode(m)}>{m === 'free' ? MODES[m] : hint(MODES[m], m)}</button>
      ))}
      <hr />
      <label className="item" data-keep data-tip="Не діє, поки ви редагуєте переклад"><input type="checkbox" checked={follow} onChange={() => layout.set({ follow: !follow })} />{hint('Виділяти рядок, який відтворюється', 'follow')}</label>
    </Menu>
  )
}

function useFullscreen(): { isFull: boolean; isIdle: boolean } {
  const [isFull, setFull] = useState(false)
  const [isIdle, setIdle] = useState(false)
  useEffect(() => {
    const onChange = (): void => setFull(document.fullscreenElement !== null)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])
  useEffect(() => {
    if (!isFull) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const wake = (): void => {
      setIdle(false)
      clearTimeout(timer)
      timer = setTimeout(() => setIdle(true), HIDE_DELAY_MS)
    }
    wake()
    window.addEventListener('pointermove', wake)
    window.addEventListener('click', wake)
    return () => { clearTimeout(timer); window.removeEventListener('pointermove', wake); window.removeEventListener('click', wake); setIdle(false) }
  }, [isFull])
  return { isFull, isIdle }
}

export function Video() {
  const { video, tracks } = project.use()
  const { doc } = editor.use()
  const { volume, muted, blocks } = layout.use()
  const { isFull, isIdle } = useFullscreen()
  const el = useRef<HTMLVideoElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [original, setOriginal] = useState(false)
  /** A click catches the subtitle in the picture instead of play and pause. */
  const [catching, setCatching] = useState(false)
  const [exactColors, setExactColors] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [overlay, setOverlay] = useState<Overlay | null>(null)
  const pictures = useMemo(() => {
    if (overlay) return tracks.find((t) => t.id === overlay.id)?.pictures ?? []
    return original ? originalPictures(tracks, doc, video?.sourceTrack ?? null) : []
  }, [overlay, original, tracks, doc, video])
  useSubtitles(el, url, original, overlay?.doc ?? null, pictures.length > 0)
  useEffect(() => setOverlay(null), [video])
  useEffect(() => { loadVideoFonts(video?.fontUrls ?? []).catch(fail) }, [video])

  // Before the effects of components that listen to the video.
  useLayoutEffect(() => { player.el = el.current }, [])
  useEffect(() => { setUrl(video?.previewUrl ?? null) }, [video])
  // Without "load" the element keeps the old video.
  useEffect(() => { if (!url) { el.current?.load(); setPlaying(false) } }, [url])
  useEffect(() => {
    if (!el.current) return
    // Loudness grows faster than the number: the square makes the slider even.
    el.current.volume = volume ** 2
    el.current.muted = muted
  }, [volume, muted, url])

  const playCopy = (): void => {
    if (video) window.api.makeProxy(video.path).then((copy) => { if (project.get().video === video && copy !== url) setUrl(copy) }, fail)
  }
  const onReady = (e: React.SyntheticEvent<HTMLVideoElement>): void => {
    if (!e.currentTarget.videoWidth) { playCopy(); return }
    player.seek(player.resumeAt)
  }
  const catchAt = async (clientX: number, clientY: number): Promise<void> => {
    if (!video || !el.current) return
    const { videoWidth, videoHeight } = el.current
    const box = el.current.getBoundingClientRect()
    // The picture keeps its shape: there can be empty bars around it.
    const scale = Math.min(box.width / videoWidth, box.height / videoHeight)
    const x = (clientX - box.left - box.width / 2) / (videoWidth * scale) + 0.5
    const y = (clientY - box.top - box.height / 2) / (videoHeight * scale) + 0.5
    if (x < 0 || x > 1 || y < 0 || y > 1) return
    notify('Пошук тексту…')
    const found = await window.api.catchText(video.path, player.time(), x, y)
    if (project.get().video !== video) return
    if (found) addCaught(found)
    if (!found) notify('Тексту не знайдено')
    else notify(found.text ? `Додано: ${found.text.replaceAll('\\N', ' ')}` : 'Текст не розпізнано. Додано рядок лише з таймінгом.')
  }
  return (
    <div className={`video ${isIdle ? 'idle' : ''}`}>
      <div className={`screen ${catching ? 'catching' : ''}`}>
        <video ref={el} className={exactColors ? 'exact' : ''} src={url ?? undefined} preload="auto" onClick={(e) => { if (catching) catchAt(e.clientX, e.clientY).catch(fail); else player.toggle() }}
          onDoubleClick={() => { if (!catching) COMMANDS.fullscreen() }} onLoadedMetadata={onReady}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => { if (url) playCopy() }} />
        {pictures.length > 0 && <PictureSubtitles pictures={pictures} />}
        {isTabOpen(blocks, 'signs') && !catching && !overlay && !isFull && <SignOverlay />}
      </div>
      <div className="bar">
        <IconButton icon={SkipBack} label={hint('Попередній рядок', 'previous')} onClick={COMMANDS.previous} />
        <IconButton icon={StepBack} label={hint('Попередній кадр', 'frameBack')} onClick={COMMANDS.frameBack} />
        <IconButton icon={playing ? Pause : Play} label={hint(playing ? 'Пауза' : 'Відтворити', 'play')} onClick={COMMANDS.play} />
        <IconButton icon={StepForward} label={hint('Наступний кадр', 'frameForward')} onClick={COMMANDS.frameForward} />
        <IconButton icon={SkipForward} label={hint('Наступний рядок', 'next')} onClick={COMMANDS.next} />
        <PlayModeMenu />
        <Clock />
        <span className="space" />
        <IconButton icon={TextSelect} label="Розпізнати вшиті субтитри: увімкніть і клацніть текст на відео" active={catching} onClick={() => setCatching(!catching)} />
        <OverlayMenu overlay={overlay} onChange={setOverlay} />
        <IconButton icon={Eye} label="Показати оригінал" active={original} onClick={() => setOriginal(!original)} />
        <IconButton icon={Palette} label="Точні кольори відео, як в експорті" active={exactColors} onClick={() => setExactColors(!exactColors)} />
        <IconButton icon={muted ? VolumeX : Volume2} label={muted ? 'Увімкнути звук' : 'Вимкнути звук'} onClick={() => layout.set({ muted: !muted })} />
        <input type="range" className="volume" min={0} max={1} step={0.02} value={muted ? 0 : volume} aria-label="Гучність" data-tip="Гучність"
          onChange={(e) => layout.set({ volume: Number(e.target.value), muted: false })} />
        <IconButton icon={isFull ? Minimize : Maximize} label={hint(isFull ? 'Вийти з повного екрана' : 'На весь екран', 'fullscreen')} onClick={COMMANDS.fullscreen} />
      </div>
    </div>
  )
}
