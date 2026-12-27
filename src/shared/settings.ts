import { z } from 'zod'

const hotkey = z.array(z.string())
export const COMMANDS = [
  'save', 'undo', 'redo', 'play', 'replay', 'startHere', 'endHere', 'approve', 'doubt', 'previous', 'next', 'previousHere', 'nextHere',
  'back', 'forward', 'frameBack', 'frameForward', 'replace', 'delete', 'deselect', 'fullscreen', 'loop', 'stop', 'follow'
] as const
export type Command = (typeof COMMANDS)[number]
export const ENCODERS = ['h264_nvenc', 'libx264', 'hevc_nvenc', 'libx265'] as const
export type Encoder = (typeof ENCODERS)[number]
/** All except Claude use the Agent Client Protocol. */
export const AGENTS = ['claude', 'codex', 'antigravity', 'opencode', 'custom'] as const
export type Agent = (typeof AGENTS)[number]
export const AGENT_NAMES: Record<Agent, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode', custom: 'Агент' }

const pattern = z.string().refine((s) => { try { return !!new RegExp(s) } catch { return false } }, 'неправильний регулярний вираз')

/** The defaults are in config/settings.json, the changes of the user in their own file. */
export const settingsSchema = z.object({
  files: z.object({
    workSuffix: z.string().regex(/^\..+\.ass$/), glossary: z.string().min(1), libraryDir: z.string(),
    autosaveDelayMs: z.number().min(0), backupsPerEpisode: z.number().int().min(1), cacheDays: z.number().min(1)
  }),
  playback: z.object({ seekStepSeconds: z.number().positive(), marginPercent: z.number().min(0).max(45) }),
  checks: z.object({ maxCharsPerSecond: z.number().positive() }),
  source: z.object({ languages: z.array(z.string()), skipTitles: pattern }),
  /** Track language -> Tesseract language. Image tracks in other languages are not read. */
  ocr: z.object({ languages: z.record(z.string(), z.string()) }),
  /** How long the model stays in memory after the last phrase. */
  speech: z.object({ idleMinutes: z.number().min(0).max(1440) }),
  segments: z.object({ names: z.record(z.string(), pattern), songSeconds: z.number(), songToleranceSeconds: z.number() }),
  signs: z.object({
    gapMs: z.number(), snapDistance: z.number().min(0),
    tolerance: z.object({ position: z.number(), size: z.number(), angle: z.number(), color: z.number(), other: z.number() })
  }),
  preview: z.object({ proxyHeight: z.number().int().positive() }),
  export: z.object({
    nameSuffix: z.string(), trackLanguage: z.string(), trackTitle: z.string(), audioBitrate: z.string(),
    encoder: z.enum(ENCODERS), quality: z.number()
  }),
  agent: z.object({ kind: z.enum(AGENTS), command: z.string() }),
  /** "model" is only for Claude, the rest is for all agents. */
  claude: z.object({
    model: z.string(), prompts: z.array(z.object({ label: z.string(), text: z.string() })), translateSelected: z.string()
  }),
  hotkeys: z.record(z.enum(COMMANDS), hotkey)
})
export type Settings = z.infer<typeof settingsSchema>

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Lists are replaced as a whole. */
export function withChanges(base: unknown, changes: unknown): unknown {
  if (!isObject(base) || !isObject(changes)) return changes === undefined ? base : changes
  return Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(changes)])].map((k) => [k, withChanges(base[k], changes[k])]))
}

/** A new default can use a key that the user gave to another command. The choice of the user wins. */
export function withUserKeys(value: Settings, changes: unknown): Settings {
  const own = isObject(changes) && isObject(changes.hotkeys) ? changes.hotkeys : {}
  const taken = new Set(Object.values(own).flat())
  const hotkeys = Object.fromEntries(Object.entries(value.hotkeys).map(([c, keys]) => [c, c in own ? keys : keys.filter((k) => !taken.has(k))]))
  return { ...value, hotkeys: hotkeys as Settings['hotkeys'] }
}

/** Only the differences: new defaults still reach the user. */
export function changesFrom(base: unknown, value: unknown): unknown {
  if (!isObject(base) || !isObject(value)) return JSON.stringify(base) === JSON.stringify(value) ? undefined : value
  const entries = Object.keys(value).map((k) => [k, changesFrom(base[k], value[k])]).filter(([, v]) => v !== undefined)
  return entries.length ? Object.fromEntries(entries) : undefined
}
