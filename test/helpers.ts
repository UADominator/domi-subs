import { readFileSync } from 'node:fs'
import { settingsSchema } from '../src/shared/settings'

export const settings = settingsSchema.parse(JSON.parse(readFileSync('config/settings.json', 'utf8')))

export const ass = (...events: string[]): string => `[Script Info]
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, Alignment
Style: Default,Arial,20,2
Style: OP,Fancy,30,2

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join('\n')}
`
