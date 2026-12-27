import { isSamePhrase, MAX_SPEECH_MS, overlaps, type Transcript } from '../../../shared/transcripts'
import { transcribe } from './speech'
import { transcripts } from './transcripts'

const describe = (t: Transcript): string => `${t.start}-${t.end}: ${t.text}${t.edited ? ' (corrected by the user)' : ` (${t.model})`}`

async function transcribeAudio({ start, end, model }: { start: number; end: number; model?: string }): Promise<string> {
  if (end <= start) throw new Error('"end" must be after "start"')
  if (end - start > MAX_SPEECH_MS) throw new Error(`At most ${MAX_SPEECH_MS / 1000} seconds at a time`)
  // A new result would take the place of the correction.
  const corrected = transcripts.get().items.find((t) => t.edited && isSamePhrase(t, { start, end }))
  if (corrected) return describe(corrected)
  const found = await transcribe(start, end, undefined, undefined, model)
  return found ? describe(found) : 'No speech found there'
}

export const SPEECH_TOOLS: Record<string, (args: any) => string | Promise<string>> = {
  transcribe_audio: transcribeAudio,
  get_transcripts: ({ from, to }: { from: number; to: number }) =>
    transcripts.get().items.filter((t) => overlaps(t, { start: from, end: to })).map(describe).join('\n') || 'Nothing is recognized there yet'
}
