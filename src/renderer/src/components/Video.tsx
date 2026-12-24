import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import JASSUB from 'jassub'
import fallbackFont from 'jassub/dist/default.woff2?url'
import { Eye, Pause, Play, Repeat, SkipBack, SkipForward, StepBack, StepForward, TextSelect, Volume2, VolumeX } from 'lucide-react'
import { type Doc, serializeAss } from '../../../shared/document'
import { formatTime } from '../../../shared/time'
import { COMMANDS, hint } from '../state/commands'
import { addCaught, editor } from '../state/editor'
import { layout, type PlayMode } from '../state/layout'
import { fail, notify } from '../state/notice'
import { player } from '../state/player'
import { preview } from '../state/preview'
import { project } from '../state/project'
import { SignOverlay } from './SignOverlay'
import { IconButton, Menu } from './ui'

const REDRAW_DELAY_MS = 120
/** A Windows font loads after the first drawing, and a paused video does not draw again by itself. */
const FONT_DELAY_MS = 600
const MODES: Record<PlayMode, string> = { free: 'Продовжити', stop: 'Зупинити', loop: 'Повторювати' }

const subtitles = (doc: Doc, original: boolean): string =>
  serializeAss(original ? { ...doc, lines: doc.lines.map((l) => ({ ...l, text: l.orig ?? l.text })) } : doc, true)

/** libass, the same renderer that the export uses. While it is busy, only the newest text waits. */
class Screen {
  private readonly renderer: JASSUB
  private next: string | null = null
  private isBusy = false
  private isClosed = false

  constructor(video: HTMLVideoElement, content: string, fonts: string[]) {
    // The fallback font has Cyrillic: without it the first drawing shows empty boxes.
    this.renderer = new JASSUB({ video, subContent: content, fonts: [...fonts, fallbackFont], queryFonts: 'local' })
    this.renderer.ready.catch(fail)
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
        await this.renderer.resize(true)
      }
      setTimeout(() => { if (!this.isClosed) this.renderer.resize(true).catch(fail) }, FONT_DELAY_MS)
    } finally {
      this.isBusy = false
    }
  }

  close(): void {
    this.isClosed = true
    void this.renderer.destroy()
  }
}

function useSubtitles(video: React.RefObject<HTMLVideoElement | null>, url: string | null, original: boolean): void {
  const { doc } = editor.use()
  const { doc: draft } = preview.use()
  const screen = useRef<Screen | null>(null)

  useEffect(() => {
    if (!url || !video.current) return
    const next = new Screen(video.current, subtitles(editor.get().doc, original), project.get().video?.fontUrls ?? [])
    screen.current = next
    return () => { screen.current = null; next.close() }
  }, [url])
  useEffect(() => {
    if (draft) { screen.current?.show(subtitles(draft, original)).catch(fail); return }
    const timer = setTimeout(() => screen.current?.show(subtitles(doc, original)).catch(fail), REDRAW_DELAY_MS)
    return () => clearTimeout(timer)
  }, [doc, draft, original])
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
        <button key={m} className={`item ${m === playMode ? 'on' : ''}`} aria-pressed={m === playMode} onClick={() => layout.set({ playMode: m })}>{MODES[m]}</button>
      ))}
      <hr />
      <label className="item" data-keep data-tip="Не діє, поки ви редагуєте переклад"><input type="checkbox" checked={follow} onChange={() => layout.set({ follow: !follow })} />Виділяти рядок, який відтворюється</label>
    </Menu>
  )
}

export function Video() {
  const { video } = project.use()
  const { volume, muted, tab } = layout.use()
  const el = useRef<HTMLVideoElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [original, setOriginal] = useState(false)
  /** A click catches the subtitle in the picture instead of play and pause. */
  const [catching, setCatching] = useState(false)
  const [playing, setPlaying] = useState(false)
  useSubtitles(el, url, original)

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
    <div className="video">
      <div className={`screen ${catching ? 'catching' : ''}`}>
        <video ref={el} src={url ?? undefined} preload="auto" onClick={(e) => { if (catching) catchAt(e.clientX, e.clientY).catch(fail); else player.toggle() }} onLoadedMetadata={onReady}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => { if (url) playCopy() }} />
        {tab === 'signs' && !catching && <SignOverlay />}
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
        <IconButton icon={Eye} label="Показати оригінал" active={original} onClick={() => setOriginal(!original)} />
        <IconButton icon={muted ? VolumeX : Volume2} label={muted ? 'Увімкнути звук' : 'Вимкнути звук'} onClick={() => layout.set({ muted: !muted })} />
        <input type="range" className="volume" min={0} max={1} step={0.02} value={muted ? 0 : volume} aria-label="Гучність" data-tip="Гучність"
          onChange={(e) => layout.set({ volume: Number(e.target.value), muted: false })} />
      </div>
    </div>
  )
}
