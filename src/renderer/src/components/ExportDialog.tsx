import { useState } from 'react'
import type { ExportOptions, SourceQuality } from '../../../shared/api'
import { serializeAss } from '../../../shared/document'
import { type Encoder, ENCODERS } from '../../../shared/settings'
import { editor } from '../state/editor'
import { countRows } from '../state/rows'
import { attempt, notify } from '../state/notice'
import { project } from '../state/project'
import { settings } from '../state/settings'

const MODES = {
  burn: { title: 'Відео з вшитими субтитрами', note: 'MP4, субтитри завжди видно' },
  mux: { title: 'Відео з доріжкою субтитрів', note: 'MKV, субтитри можна вимкнути' },
  ass: { title: 'Лише субтитри', note: 'ASS, без тексту оригіналу' }
}
export const ENCODER_NAMES: Record<Encoder, string> = {
  h264_nvenc: 'H.264, відеокарта, швидко', libx264: 'H.264 (x264), процесор',
  hevc_nvenc: 'H.265, відеокарта, швидко', libx265: 'H.265 (x265), процесор, найменший файл'
}
const CODEC_NAMES: Record<string, string> = { h264: 'H.264', hevc: 'H.265', av1: 'AV1', vp9: 'VP9' }

function describe(q: SourceQuality): string {
  const number = (n: number): string => n.toLocaleString('uk', { maximumFractionDigits: 1 })
  return [
    `${CODEC_NAMES[q.codec] ?? q.codec} ${q.bits} біт`, `${q.width}×${q.height}`,
    `${number(q.bitrate / 1e6)} Мбіт/с${q.isWholeFile ? ' разом зі звуком' : ''}`, `${number(q.size / 2 ** 20)} МБ`
  ].join(', ')
}

export function ExportDialog({ close }: { close: () => void }) {
  const { video, path } = project.use()
  const { doc } = editor.use()
  const [mode, setMode] = useState<keyof typeof MODES>(video ? 'burn' : 'ass')
  const [encoder, setEncoder] = useState(settings().export.encoder)
  const [quality, setQuality] = useState(settings().export.quality)
  const [dropOthers, setDropOthers] = useState(true)
  const untranslated = countRows().new

  const start = attempt(async () => {
    close()
    const ass = serializeAss(doc, true)
    const { nameSuffix } = settings().export
    const options = { video: video?.path ?? '', ass, dropOthers, encoder, quality }
    const out = mode === 'ass'
      ? await window.api.exportAss(path!.slice(0, -settings().files.workSuffix.length) + `${nameSuffix}.ass`, ass)
      : await window.api.exportVideo({ ...options, mode } satisfies ExportOptions)
    if (out) notify(`Експорт завершено: ${out}`)
  })
  return (
    <div className="backdrop" onClick={close}>
      <div className="dialog" role="dialog" aria-label="Експорт" onClick={(e) => e.stopPropagation()}>
        <h2>Експорт</h2>
        {(Object.keys(MODES) as (keyof typeof MODES)[]).map((m) => (
          <label key={m} className={`choice ${m === mode ? 'on' : ''}`}>
            <input type="radio" name="mode" checked={m === mode} disabled={m !== 'ass' && !video} onChange={() => setMode(m)} />
            <span>{MODES[m].title}<small>{MODES[m].note}</small></span>
          </label>
        ))}
        {mode === 'burn' && video && <small>Оригінал: {describe(video.quality)}</small>}
        {mode === 'burn' && <div className="fields">
          <label>Кодек
            <select value={encoder} onChange={(e) => setEncoder(e.target.value as Encoder)}>
              {ENCODERS.map((x) => <option key={x} value={x}>{ENCODER_NAMES[x]}</option>)}
            </select>
          </label>
          <label>Стиснення
            <input type="range" min={14} max={30} value={quality} onChange={(e) => setQuality(Number(e.target.value))} data-tip="Менше значення дає кращу якість" />
            <small>{quality}</small>
          </label>
        </div>}
        {mode === 'mux' && <label><input type="checkbox" checked={dropOthers} onChange={() => setDropOthers(!dropOthers)} />Прибрати інші субтитри</label>}
        {untranslated > 0 && <p className="bad">Рядків без перекладу: {untranslated}. У них залишиться оригінал.</p>}
        <div className="bar end"><button onClick={close}>Скасувати</button><button className="primary" onClick={start}>Експортувати</button></div>
      </div>
    </div>
  )
}
