import { useEffect, useState } from 'react'
import { ArrowLeftToLine, ArrowRightToLine, BookmarkPlus, FolderOpen, ListChecks, Trash2, X } from 'lucide-react'
import type { LibraryItem } from '../../../shared/api'
import { fragmentFile } from '../../../shared/fragment'
import { inSegment, segmentsFromChapters } from '../../../shared/segments'
import { formatTime } from '../../../shared/time'
import { editor, fragmentOf, markSegment, pasteFragment, removeSegment, select } from '../state/editor'
import { attempt, fail } from '../state/notice'
import { player } from '../state/player'
import { project } from '../state/project'
import { useSettings } from '../state/settings'
import { IconButton, TimeInput } from './ui'

/** Waits for its name. segment null = the selected lines. */
interface Draft { name: string; segment: string | null }

function Song({ name, onSave }: { name: string; onSave: () => void }) {
  const { doc } = editor.use()
  const song = doc.segments.find((s) => s.name === name)
  if (!song) return (
    <div className="card song"><b>{name}</b><span className="space" /><button onClick={() => markSegment(name, { start: player.time() })}>Почати тут</button></div>
  )
  const lines = doc.lines.filter((l) => inSegment(l, song))
  return (
    <div className="card">
      <div className="bar"><b>{name}</b><small>{Math.round((song.end - song.start) / 1000)} с</small><span className="space" />
        <IconButton icon={ListChecks} label="Виділити рядки" onClick={() => { select(lines); player.seek(song.start) }} disabled={!lines.length} />
        <IconButton icon={BookmarkPlus} label="Зберегти до бібліотеки" onClick={onSave} disabled={!lines.length} />
        <IconButton icon={X} label="Прибрати позначку" onClick={() => removeSegment(name)} />
      </div>
      <div className="bar">
        <TimeInput label="Початок" value={song.start} onChange={(start) => markSegment(name, { start })} />
        <IconButton icon={ArrowLeftToLine} label="Почати тут" onClick={() => markSegment(name, { start: player.time() })} />
        <TimeInput label="Кінець" value={song.end} onChange={(end) => markSegment(name, { end })} />
        <IconButton icon={ArrowRightToLine} label="Закінчити тут" onClick={() => markSegment(name, { end: player.time() })} />
      </div>
    </div>
  )
}

export function FragmentsPanel() {
  const { doc, selected } = editor.use()
  const { video, path } = project.use()
  const { segments } = useSettings()
  const [items, setItems] = useState<LibraryItem[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const refresh = (): Promise<void> => window.api.library().then(setItems)
  useEffect(() => {
    const load = (): void => { refresh().catch(fail) }
    load()
    // Files can change while the user is in the library folder.
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [])

  const series = video?.path.split(/[\\/]/).at(-2) ?? ''
  const songs = [...new Set([...Object.keys(segments.names), ...doc.segments.map((s) => s.name)])]
  const found = video ? segmentsFromChapters(video.chapters, segments) : []
  const missing = found.filter((s) => !doc.segments.some((x) => x.name === s.name))

  const saveDraft = attempt(async () => {
    const fragment = fragmentOf(draft!.name.trim(), draft!.segment)
    // Windows file names ignore case.
    const file = fragmentFile(fragment.name).toLowerCase()
    if (items.some((i) => i.fragment.name === fragment.name || i.file.toLowerCase() === file) && !confirm(`Фрагмент «${fragment.name}» уже існує. Замінити його?`)) return
    await window.api.saveFragment(fragment)
    setDraft(null)
    await refresh()
  })
  const insert = ({ fragment }: LibraryItem): (() => void) => attempt(() => pasteFragment(fragment))
  return (
    <div className="panel">
      {songs.map((name) => <Song key={name} name={name} onSave={() => setDraft({ name: `${series} ${name}`.trim(), segment: name })} />)}
      {missing.length > 0 && <button className="wide" onClick={() => missing.forEach((s) => markSegment(s.name, s))}>Взяти з розділів відео</button>}
      <div className="bar heading"><h2>Бібліотека</h2><span className="space" />
        <IconButton icon={FolderOpen} label="Відкрити папку" onClick={attempt(window.api.openLibrary)} />
      </div>
      {draft ? <form className="card" onSubmit={(e) => { e.preventDefault(); saveDraft() }}>
        <input autoFocus aria-label="Назва" placeholder="Назва" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        <div className="bar end"><button type="button" onClick={() => setDraft(null)}>Скасувати</button><button className="primary" disabled={!draft.name.trim()}>Зберегти</button></div>
      </form> : <button className="wide" disabled={!selected.size} onClick={() => setDraft({ name: '', segment: null })}><BookmarkPlus size={15} />Зберегти виділене ({selected.size})</button>}
      {items.map((item) => (
        <div key={item.file} className="card song">
          <span className="title" data-tip={item.fragment.name}>{item.fragment.name}<small>Рядків: {item.fragment.lines.length}, {formatTime(item.fragment.duration).slice(2, -3)}</small></span>
          <button disabled={!path} onClick={insert(item)} data-tip={item.fragment.segment ? `Вставити на місце «${item.fragment.segment}»` : 'Вставити з поточного моменту'}>Вставити</button>
          <IconButton icon={Trash2} label="Перемістити в кошик" onClick={attempt(async () => { await window.api.deleteFragment(item.file); await refresh() })} />
        </div>
      ))}
    </div>
  )
}
