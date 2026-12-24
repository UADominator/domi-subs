import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import { z } from 'zod'
import type { ChatEvent } from '../shared/api'
import { settings, systemPrompt } from './settings'

const SERVER = 'subs'
const id = z.number().int()

const TOOLS: Record<string, [description: string, input: z.ZodRawShape]> = {
  get_state: ['Overview: file, number of rows, progress, segments, selected rows, playhead.', {}],
  get_lines: ['Read rows by number (inclusive). Returns at most 150 rows.', {
    from: z.number().int(), to: z.number().int(), only: z.enum(['all', 'untranslated', 'doubt']).default('all')
  }],
  search_lines: ['Find rows whose original or translation contains the text.', { query: z.string() }],
  set_translations: ['Write translations. Rejected rows come back with the reason.', {
    items: z.array(z.object({ id, text: z.string(), status: z.enum(['ai', 'doubt']).default('ai') }))
  }],
  set_timing: ['Change the start and end of single lines, in milliseconds.', {
    items: z.array(z.object({ id, start: z.number(), end: z.number() }))
  }],
  get_glossary: ['Read the glossary of the series.', {}],
  set_terms: ['Add glossary terms, or update them by the "en" key. "stem" is the unchanging part of the Ukrainian form; use | between variants.', {
    items: z.array(z.object({ en: z.string(), uk: z.string(), stem: z.string(), note: z.string().optional() }))
  }],
  get_issues: ['List the problems found by the checks: reading speed, tags, glossary, spelling.', {}]
}

async function findClaude(): Promise<string> {
  const local = join(homedir(), '.local', 'bin', 'claude.exe')
  if (existsSync(local)) return local
  const found = await promisify(execFile)('where', ['claude.exe']).then((r) => r.stdout.split(/\r?\n/)[0].trim(), () => '')
  if (!found) throw new Error('Claude Code не знайдено. Установіть його та увійдіть в обліковий запис.')
  return found
}

let current: AbortController | null = null
export const stop = (): void => current?.abort()

export async function send(
  prompt: string, session: string | null, emit: (e: ChatEvent) => void, callTool: (name: string, args: unknown) => Promise<string>
): Promise<void> {
  if (current) throw new Error('Дочекайтеся, доки Claude завершить відповідь')
  const abort = new AbortController()
  current = abort
  let hasFailed = false
  try {
    const { query, tool, createSdkMcpServer } = await import('@anthropic-ai/claude-agent-sdk')
    const tools = Object.entries(TOOLS).map(([name, [description, input]]) => tool(name, description, input, async (args) => {
      try {
        return { content: [{ type: 'text' as const, text: await callTool(name, args) }] }
      } catch (e) {
        return { content: [{ type: 'text' as const, text: String(e) }], isError: true }
      }
    }))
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
