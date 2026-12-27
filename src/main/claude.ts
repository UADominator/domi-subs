import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import { z } from 'zod'
import type { ChatEvent, ToolResult } from '../shared/api'
import { MIN_SIZE, SHAPE_KINDS } from '../shared/shapes'
import { settings, systemPrompt } from './settings'

export const SERVER = 'subs'
const id = z.number().int()
const ids = z.array(id).min(1)
const ms = z.number().min(0)
const color = z.string().regex(/^#[0-9a-f]{6}$/i).describe('#RRGGBB')
const side = z.number().min(MIN_SIZE)
const shapeLook = {
  color: color.optional(), opacity: z.number().min(0).max(1).optional(), blur: z.number().min(0).optional().describe('Softens the edges'),
  border: z.number().min(0).optional().describe('Width of the outline'), borderColor: color.optional()
}
const scope = z.enum(['row', 'shape', 'line']).default('row').describe('"shape" = all lines of the drawing with this id, not the other drawings of its row')

export const TOOLS: Record<string, [description: string, input: z.ZodRawShape]> = {
  get_state: ['Overview: file, number of rows, progress, segments, selected rows, size of the script frame, speech models.', {}],
  get_lines: ['Read rows by number (inclusive). Returns at most 150 rows.', {
    from: z.number().int(), to: z.number().int(), only: z.enum(['all', 'untranslated', 'doubt']).default('all')
  }],
  search_lines: ['Find rows whose original or translation contains the text.', { query: z.string() }],
  set_translations: ['Write translations. Rejected rows come back with the reason.', {
    items: z.array(z.object({ id, text: z.string(), status: z.enum(['ai', 'doubt']).default('ai') }))
  }],
  get_frame: ['Look at one moment of the video. "none" = the picture without our subtitles, "original" = with the original subtitles, "translation" = with the current translation. Images are expensive: call it only when the text and the references cannot answer the question, or to check a style, position or animation that you changed.', {
    time: ms.describe('Milliseconds. Take a moment inside the line: at its exact start the video can still show the frame before it'), subtitles: z.enum(['none', 'original', 'translation'])
  }],
  get_colors: ['Read exact colours of the clean video at points of the script frame. Use it to match a sign or a shape to the picture: the colours of an image from get_frame are not exact. The values are right for this file: they allow for its YCbCr Matrix.', {
    time: ms, points: z.array(z.object({ x: z.number(), y: z.number() })).min(1).max(50)
  }],
  read_burned_text: ['Read text that is part of the video picture, and find when it appears and disappears. Works for still, light letters with a dark outline or background, at most 30 seconds in each direction. Changes nothing: add the line with add_lines. The text can have recognition mistakes.', {
    time: ms.describe('Milliseconds. A moment when the text is fully visible'), x: z.number().describe('A point on a letter, in the script frame'), y: z.number()
  }],
  transcribe_audio: ['Recognize the speech in a part of the episode with a speech model on this computer, at most 60 seconds. The user sees the result too. Start a little before the phrase and end a little after it: the times of a line often cut it. The text can have mistakes, mostly in names, quiet words and speech over music. A second model can settle a doubt. A new result takes the place of the earlier one for the same phrase.', {
    start: ms, end: ms, model: z.string().optional().describe('A name from get_state. Without it, the model that the user selected')
  }],
  get_transcripts: ['Read the speech that is already recognized in a part of the episode, with the corrections of the user.', { from: ms, to: ms }],
  add_shapes: ['Draw shapes, for example to cover a sign in the video. x and y are the middle, all sizes are in the script frame. A higher layer covers a lower one. Returns their ids. Drawings of one style that touch in time are one row. To change the time or layer of one shape, or to delete it, use the tools for lines with the scope "shape". To animate it, use set_animation with the scope "shape".', {
    items: z.array(z.object({
      kind: z.enum(SHAPE_KINDS), start: ms, end: ms, x: z.number(), y: z.number(), width: side, height: side, radius: z.number().positive().optional().describe('Only for "round"'),
      angle: z.number().default(0), layer: z.number().int().min(0).default(0), ...shapeLook
    }))
  }],
  edit_shapes: ['Change drawings. get_details shows their values now. A value that is not given stays as it is. For a moving shape, x, y and angle are for its start, and the whole motion moves with them.', {
    items: z.array(z.object({
      id, kind: z.enum(SHAPE_KINDS).optional(), x: z.number().optional(), y: z.number().optional(), width: side.optional(), height: side.optional(),
      radius: z.number().positive().optional(), angle: z.number().optional(), ...shapeLook
    }))
  }],
  add_background: ['Put a rounded, half-transparent black shape under the text of a line. It gets the size, motion and fades of the text. Change it with edit_shapes.', { id }],
  get_details: ['Read every line of one row with its raw tags, and the animation points of the sign. Times are in milliseconds.', { id }],
  set_timing: ['Change start and end, in milliseconds. "row" = the whole group: a move by an equal step moves all its lines, else only the outer edges change. "line" = only the line with this id.', {
    items: z.array(z.object({ id, start: ms, end: ms, scope }))
  }],
  shift_rows: ['Move all rows in a range of row numbers (inclusive) in time, without a change of length. A negative "by" moves them earlier.', {
    from: z.number().int(), to: z.number().int(), by: z.number().int().describe('Milliseconds')
  }],
  add_lines: ['Add new lines, for example for a sign or speech without a subtitle. Returns their ids.', {
    items: z.array(z.object({
      start: ms, end: ms, text: z.string(), style: z.string(), layer: z.number().int().min(0).default(0), name: z.string().default(''),
      orig: z.string().optional().describe('The text in the video, when it is known'), tags: z.string().default('').describe('For example \\an8\\pos(960,80)'),
      status: z.enum(['ai', 'doubt']).default('ai')
    }))
  }],
  delete_lines: ['Delete lines.', { ids, scope }],
  edit_lines: ['Give lines another style, layer, actor name, margins or leading override tags. "tags" replaces all leading tags of the line: read them with get_details first. An empty string removes them.', {
    items: z.array(z.object({
      ids, scope, style: z.string().optional(), layer: z.number().int().min(0).optional(), name: z.string().optional(), marginL: z.number().int().min(0).optional(),
      marginR: z.number().int().min(0).optional(), marginV: z.number().int().min(0).optional(), tags: z.string().optional()
    }))
  }],
  get_styles: ['List the styles of the file with all fields and the number of lines.', {}],
  set_styles: ['Change styles, or create them when the name is new. A new style is a copy of "basedOn". Fields have the names from get_styles, colours are "#RRGGBB" or "&HAABBGGRR".', {
    items: z.array(z.object({ name: z.string(), basedOn: z.string().optional(), fields: z.record(z.string(), z.string()) }))
  }],
  get_fonts: ['Find fonts in the video and in the system by a part of the name.', { query: z.string().default('') }],
  set_animation: ['Replace the points of a sign, and its fades. Between points the position, scale and rotation change evenly. One point = the sign stands still. A value that is not given stays as it is. Coordinates belong to the script frame, times are milliseconds of the episode. "row" = the whole group, "shape" = only the drawing with this id, not the other drawings of its row.', {
    id, scope: z.enum(['row', 'shape']).default('row'), fadeIn: ms.optional(), fadeOut: ms.optional(),
    points: z.array(z.object({
      time: ms, x: z.number().optional(), y: z.number().optional(), scaleX: z.number().positive().optional(), scaleY: z.number().positive().optional(), angle: z.number().optional()
    })).default([])
  }],
  merge_frames: ['Turn a sign made frame by frame into as few animated lines as possible. The ids can change.', { id }],
  mark_segment: ['Mark a named part of the episode, such as Opening. Replaces the mark with the same name and changes no lines.', { name: z.string().min(1), start: ms, end: ms }],
  unmark_segment: ['Remove the mark of a segment. The lines stay.', { name: z.string() }],
  list_fragments: ['List the library of fragments: reusable pieces of subtitles, shared by all episodes.', {}],
  save_fragment: ['Save lines to the library, either a marked segment or rows by id. The undo of the editor does not cover the library.', {
    name: z.string(), segment: z.string().optional(), ids: ids.optional(), replace: z.boolean().default(false).describe('Replace the fragment with this name. The old one goes to the recycle bin')
  }],
  insert_fragment: ['Insert a fragment into the episode. A song without "at" replaces all lines of the marked segment with the same name. With "at" nothing is replaced.', {
    name: z.string(), at: ms.optional().describe('Milliseconds. Without it: the marked segment, else the playhead')
  }],
  delete_fragment: ['Move a fragment of the library to the recycle bin.', { name: z.string() }],
  get_glossary: ['Read the glossary of the series.', {}],
  set_terms: ['Add glossary terms, or update them by the "en" key. "stem" is the unchanging part of the Ukrainian form; use | between variants.', {
    items: z.array(z.object({ en: z.string(), uk: z.string(), stem: z.string(), note: z.string().optional() }))
  }],
  get_issues: ['List the problems found by the checks: reading speed, tags, glossary, spelling.', {}]
}

export type CallTool = (name: string, args: unknown) => Promise<ToolResult>

export async function runTool(callTool: CallTool, name: string, args: unknown) {
  try {
    const { text, image } = await callTool(name, args)
    return { content: [{ type: 'text' as const, text }, ...(image ? [{ type: 'image' as const, data: image, mimeType: 'image/jpeg' }] : [])] }
  } catch (e) {
    return { content: [{ type: 'text' as const, text: String(e) }], isError: true }
  }
}

async function findClaude(): Promise<string> {
  const [name, finder] = process.platform === 'win32' ? ['claude.exe', 'where'] : ['claude', 'which']
  const local = join(homedir(), '.local', 'bin', name)
  if (existsSync(local)) return local
  const found = await promisify(execFile)(finder, [name]).then((r) => r.stdout.split(/\r?\n/)[0].trim(), () => '')
  if (!found) throw new Error('Claude Code не знайдено. Установіть його та увійдіть в обліковий запис.')
  return found
}

let current: AbortController | null = null
export const stop = (): void => current?.abort()

export async function send(
  prompt: string, session: string | null, emit: (e: ChatEvent) => void, callTool: CallTool
): Promise<void> {
  if (current) throw new Error('Дочекайтеся, доки Claude завершить відповідь')
  const abort = new AbortController()
  current = abort
  let hasFailed = false
  try {
    const { query, tool, createSdkMcpServer } = await import('@anthropic-ai/claude-agent-sdk')
    const tools = Object.entries(TOOLS).map(([name, [description, input]]) => tool(name, description, input, (args) => runTool(callTool, name, args)))
    const messages = query({
      prompt,
      options: {
        abortController: abort,
        pathToClaudeCodeExecutable: await findClaude(),
        cwd: app.getPath('userData'),
        model: settings().claude.model || undefined,
        resume: session ?? undefined,
        systemPrompt: systemPrompt(),
        // Claude gets only our tools: no files, no shell, no personal settings.
        settingSources: [],
        strictMcpConfig: true,
        tools: [],
        mcpServers: { [SERVER]: createSdkMcpServer({ name: SERVER, tools, alwaysLoad: true }) },
        allowedTools: Object.keys(TOOLS).map((n) => `mcp__${SERVER}__${n}`),
        includePartialMessages: true
      }
    })
    for await (const m of messages) {
      if (m.type === 'system' && m.subtype === 'init') emit({ type: 'session', id: m.session_id })
      else if (m.type === 'stream_event') {
        const e = m.event
        if (e.type === 'content_block_start' && e.content_block.type === 'text') emit({ type: 'text', text: '\n' })
        if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') emit({ type: 'text', text: e.delta.text })
      } else if (m.type === 'assistant') {
        for (const b of m.message.content) {
          if (b.type === 'tool_use') emit({ type: 'tool', name: b.name.replace(`mcp__${SERVER}__`, '') })
        }
      } else if (m.type === 'result' && m.is_error) {
        hasFailed = true
        emit({ type: 'error', message: m.subtype === 'success' ? m.result : m.errors.join('\n') || m.subtype })
      }
    }
  } catch (e) {
    // After an error result, the SDK throws the same error again.
    if (!abort.signal.aborted && !hasFailed) emit({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  } finally {
    current = null
    emit({ type: 'done' })
  }
}
