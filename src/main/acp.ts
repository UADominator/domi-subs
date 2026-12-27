import { type ChildProcess, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { delimiter, join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { setTimeout } from 'node:timers/promises'
import type { ClientContext, NewSessionRequest, RequestPermissionRequest, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { app } from 'electron'
import type { ChatEvent, ToolResult } from '../shared/api'
import type { Agent } from '../shared/settings'
import { type CallTool, runTool, SERVER, TOOLS } from './claude'
import { settings, systemPrompt } from './settings'

const AUTH_REQUIRED = -32000
/** A stopped agent is killed after this time. */
const STOP_MS = 2000
/** Some shells wait for something at the start. */
const SHELL_MS = 5000
const MARK = '--domi-path--'
/** Silence that ends the replay of an old chat. */
const REPLAY_SILENCE_MS = 300
/** Some agents give up on a tool that is silent for a minute, and speech recognition can take longer. */
const PROGRESS_MS = 10_000
const OPENCODE_AGENT = 'domi-subs'

interface Launch { command: string; env?: Record<string, string>; login?: string; /** Session mode with only our tools. */ mode?: string; /** Shown when the agent exits. */ hint?: string }

/** No rule for reading: Antigravity asks, and we refuse. It must read our tool descriptions from its own folder. */
const ANTIGRAVITY_RULES = {
  allow: [`mcp(${SERVER}/*)`],
  deny: ['command(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)']
}

/** Only our tools, as far as the agent can be told so. */
function launchOf(kind: Exclude<Agent, 'claude'>): Launch {
  switch (kind) {
    case 'codex': return {
      command: 'npx -y @agentclientprotocol/codex-acp@2', login: 'codex login',
      env: { INITIAL_AGENT_MODE: 'read-only', CODEX_CONFIG: JSON.stringify({ features: { shell_tool: false }, web_search: 'disabled' }) }
    }
    case 'antigravity': {
      // Own folder: the rules apply only here, the user's MCP servers and plugins stay out. The login is shared.
      const dir = join(app.getPath('userData'), 'antigravity')
      mkdirSync(join(dir, 'antigravity-cli'), { recursive: true })
      writeFileSync(join(dir, 'antigravity-cli', 'settings.json'), JSON.stringify({ permissions: ANTIGRAVITY_RULES }))
      return { command: `agy acp --gemini-dir "${dir}"`, login: 'agy', hint: 'Потрібна версія 1.5 або новіша, оновіть її командою «agy update».' }
    }
    case 'opencode': return {
      // Own agent: the last matching rule wins, and agent rules come after the user's.
      command: 'opencode acp', login: 'opencode auth login', mode: OPENCODE_AGENT,
      env: { OPENCODE_CONFIG_CONTENT: JSON.stringify({ agent: { [OPENCODE_AGENT]: { mode: 'primary', permission: { '*': 'deny', [`${SERVER}_*`]: 'allow' } } } }) }
    }
    case 'custom': {
      const { command } = settings().agent
      if (!command.trim()) throw new Error('Вкажіть команду запуску агента в налаштуваннях')
      return { command }
    }
  }
}

async function startToolServer(token: string): Promise<Server> {
  const server = createServer((req, res) => {
    // Other programs and web pages can reach the port.
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return }
    const mcp = new McpServer({ name: SERVER, version: app.getVersion() })
    for (const [name, [description, inputSchema]] of Object.entries(TOOLS)) {
      mcp.registerTool(name, { description, inputSchema }, async (args: unknown, { _meta, sendNotification }) => {
        const progressToken = _meta?.progressToken
        let progress = 0
        const timer = progressToken === undefined ? undefined : setInterval(() => {
          sendNotification({ method: 'notifications/progress', params: { progressToken, progress: ++progress } }).catch(() => {})
        }, PROGRESS_MS)
        try { return await runTool(callForAgent, name, args) } finally { clearInterval(timer) }
      })
    }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    res.on('close', () => { void mcp.close() })
    mcp.connect(transport).then(() => transport.handleRequest(req, res)).catch((e) => {
      console.error('Tool server:', e)
      res.destroy()
    })
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject).listen(0, '127.0.0.1', resolve) })
  return server
}

/** Names vary: "subs_get_state", "mcp__subs__get_state", "subs: get_state". Match the whole title: it can be a shell command. */
export function isOurTool(title: string | null | undefined): boolean {
  const name = title?.match(new RegExp(`^(?:mcp_{1,2})?${SERVER}(?:_{1,2}|: |[./])(\\w+)$`))?.[1]
  return !!name && Object.hasOwn(TOOLS, name)
}

export function answerPermission({ options }: Pick<RequestPermissionRequest, 'options'>, isAllowed: boolean): RequestPermissionResponse {
  const kinds = isAllowed ? ['allow_once', 'allow_always'] : ['reject_once', 'reject_always']
  const option = kinds.map((k) => options.find((o) => o.kind === k)).find(Boolean)
  return { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } }
}

/** The command runs in a shell: the agent is its child. */
function killTree(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  const { pid } = child
  return new Promise((resolve) => {
    child.once('exit', () => resolve())
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }).once('error', () => child.kill())
    else try { process.kill(-pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
  })
}

/** Folders that only the app has come first: the user added them in the terminal that started it. */
function joinedPath(path: string): string {
  const known = path.split(delimiter)
  return [...(process.env.PATH ?? '').split(delimiter).filter((p) => p && !known.includes(p)), ...known].join(delimiter)
}

/** A desktop menu starts the app without the PATH of the user's shell files, which has the agents. undefined = keep the own one. */
function shellPath(signal: AbortSignal): Promise<string | undefined> {
  if (process.platform === 'win32' || signal.aborted) return Promise.resolve(undefined)
  return new Promise((resolve) => {
    // Interactive: installers write to .bashrc and .zshrc.
    const shell = spawn(process.env.SHELL || '/bin/sh', ['-ilc', `printf %s '${MARK}' "$PATH" '${MARK}'`], { stdio: ['ignore', 'pipe', 'ignore'], detached: true })
    let output = ''
    const giveUp = (): void => { resolve(undefined); void killTree(shell) }
    shell.stdout.on('data', (d: Buffer) => {
      output += d.toString()
      // Not at the close: a background program of the shell files can hold the output open.
      const [, path, rest] = output.split(MARK)
      if (rest !== undefined) resolve(path ? joinedPath(path) : undefined)
    })
    shell.once('error', () => resolve(undefined))
    shell.once('close', () => resolve(undefined))
    signal.addEventListener('abort', giveUp, { once: true })
    void setTimeout(SHELL_MS).then(giveUp)
  })
}

interface Run { abort: AbortController; emit: (e: ChatEvent) => void; callTool: CallTool; hasOutput: boolean; hasExited: boolean }
let current = null as Run | null

/** Kept for the next message: a start takes seconds, and some agents lose a chat that they load again at once. */
interface Live { kind: Agent; key: string; child: ChildProcess; server: Server; agent: ClientContext; closed: AbortSignal; /** null until the chat is ready. */ id: string | null; /** For the first message, when the agent takes no system prompt. */ rules: string }
let live = null as Live | null

export const stop = (): void => current?.abort.abort()

let ending: Promise<void> = Promise.resolve()
/** Also waits for an agent that is already ending. */
export function endAgent(): Promise<void> {
  const old = live
  live = null
  if (old) {
    ending = killTree(old.child).then(() => {
      old.server.close()
      old.server.closeAllConnections()
    })
  }
  return ending
}

/** The user can switch agents during an answer. */
export function endUnused(): void {
  if (!current && live && live.kind !== settings().agent.kind) void endAgent()
}

async function callForAgent(name: string, args: unknown): Promise<ToolResult> {
  if (!current || current.abort.signal.aborted) throw new Error('The user stopped the chat')
  current.hasOutput = true
  current.emit({ type: 'tool', name })
  return current.callTool(name, args)
}

async function startAgent(kind: Agent, key: string, launch: Launch, session: string | null, { abort }: Run): Promise<Live & { id: string }> {
  const { client, methods, ndJsonStream, PROTOCOL_VERSION } = await import('@agentclientprotocol/sdk')
  // Empty folder: agents read project files from their cwd.
  const cwd = join(app.getPath('userData'), 'agent')
  mkdirSync(cwd, { recursive: true })
  const path = await shellPath(abort.signal)
  const token = randomUUID()
  const server = await startToolServer(token)
  if (abort.signal.aborted) server.close()
  abort.signal.throwIfAborted()
  const child = spawn(launch.command, { cwd, env: { ...process.env, ...(path && { PATH: path }), ...launch.env }, shell: true, windowsHide: true, detached: process.platform !== 'win32' })
  child.on('error', (e) => console.error('Agent:', e))
  child.stdin.on('error', () => {})
  child.stderr.on('data', (d: Buffer) => console.error('Agent:', d.toString()))

  /** session/load replays the old chat, which the page already has. */
  let isReady = false
  let updatedAt = 0
  const calls = new Map<string, { name?: string | null; title?: string | null }>()
  const connection = client({ name: 'domi-subs' })
    .onRequest(methods.client.session.requestPermission, ({ params }) => {
      const known = calls.get(params.toolCall.toolCallId)
      const name = params.toolCall.name ?? known?.name
      const wanted = params.toolCall.title ?? known?.title
      // The model can write the title: it counts only without a name.
      const isAllowed = isOurTool(name ?? wanted)
      // Antigravity ends its answer without a word after a refusal.
      if (!isAllowed) current?.emit({ type: 'error', message: `Агенту відмовлено в дії: ${wanted ?? name ?? 'невідома дія'}` })
      return answerPermission(params, isAllowed)
    })
    .onNotification(methods.client.session.update, ({ params: { update } }) => {
      updatedAt = Date.now()
      if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
        const known = calls.get(update.toolCallId)
        calls.set(update.toolCallId, { name: update.name ?? known?.name, title: update.title ?? known?.title })
      } else if (isReady && current && update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') {
        current.hasOutput = true
        current.emit({ type: 'text', text: update.content.text })
      }
    })
    .connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>))
  const { agent } = connection
  const mine: Live = { kind, key, child, server, agent, closed: connection.signal, id: null, rules: '' }
  live = mine
  child.once('exit', () => {
    connection.close()
    if (live !== mine) return
    if (current) current.hasExited = true
    void endAgent()
  })

  const { agentCapabilities: can } = await agent.request(methods.agent.initialize, {
    protocolVersion: PROTOCOL_VERSION, clientCapabilities: {}, clientInfo: { name: 'domi-subs', version: app.getVersion() }
  })
  if (!can?.mcpCapabilities?.http) throw new Error('Цей агент не підтримує MCP через HTTP, тому не може працювати з редактором')
  const takesRules = !!can.sessionCapabilities?.systemPrompt
  const setup: NewSessionRequest = {
    cwd,
    mcpServers: [{
      type: 'http', name: SERVER, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
      headers: [{ name: 'Authorization', value: `Bearer ${token}` }]
    }],
    ...(takesRules && { systemPrompt: { mode: 'append', content: [{ type: 'text', text: systemPrompt() }] } })
  }
  let id: string | null = null
  if (session !== null) {
    const method = can.sessionCapabilities?.resume ? methods.agent.session.resume : can.loadSession ? methods.agent.session.load : null
    // Agents delete old sessions.
    if (method) id = await agent.request(method, { ...setup, sessionId: session }).then(() => session, (e) => { console.error('Agent session:', e); return null })
    if (id !== null && method === methods.agent.session.load) {
      // Some agents still replay after their reply to session/load.
      updatedAt = Date.now()
      while (Date.now() - updatedAt < REPLAY_SILENCE_MS) await setTimeout(50)
    }
  }
  id ??= (await agent.request(methods.agent.session.new, setup)).sessionId
  // Plugins can change the default mode.
  if (launch.mode) await agent.request(methods.agent.session.setMode, { sessionId: id, modeId: launch.mode })
  isReady = true
  // Old chats get the rules again: they can be new, or the first message failed.
  return Object.assign(mine, { id, rules: takesRules ? '' : systemPrompt() })
}

/** The SDK reports agent errors as "Internal error", with the cause in the data. */
function messageOf(e: unknown): string {
  if (!(e instanceof Error)) return String(e)
  const details = (e as { data?: { details?: unknown } | null }).data?.details
  return typeof details === 'string' && details ? `${e.message}: ${details}` : e.message
}

export async function send(prompt: string, session: string | null, emit: (e: ChatEvent) => void, callTool: CallTool): Promise<void> {
  const { kind } = settings().agent
  if (kind === 'claude') throw new Error('Claude does not use ACP')
  if (current) throw new Error('Дочекайтеся, доки агент завершить відповідь')
  const abort = new AbortController()
  const run: Run = { abort, emit, callTool, hasOutput: false, hasExited: false }
  current = run
  let launch: Launch | undefined
  try {
    const { methods } = await import('@agentclientprotocol/sdk')
    abort.signal.addEventListener('abort', () => {
      const agent = live
      if (!agent) return
      if (agent.id === null) { void endAgent(); return }
      agent.agent.notify(methods.agent.session.cancel, { sessionId: agent.id }).catch(() => {})
      void setTimeout(STOP_MS).then(() => { if (current === run) void killTree(agent.child) })
    })
    abort.signal.throwIfAborted()
    launch = launchOf(kind)
    const key = JSON.stringify([launch.command, systemPrompt()])
    let ready = live
    if (ready?.key !== key || ready.id === null || ready.id !== session) {
      await endAgent()
      ready = await startAgent(kind, key, launch, session, run)
    }
    const { agent, rules } = ready
    const id = ready.id!
    if (abort.signal.aborted) return
    emit({ type: 'session', id })
    const text = rules ? `<instructions>\n${rules}\n</instructions>\n\n${prompt}` : prompt
    ready.rules = ''
    const { stopReason } = await agent.request(methods.agent.session.prompt, { sessionId: id, prompt: [{ type: 'text', text }] })
    if (abort.signal.aborted) return
    if (stopReason !== 'end_turn') emit({ type: 'error', message: `Агент зупинився: ${stopReason}` })
    // OpenCode hides the errors of a model.
    else if (!run.hasOutput) emit({ type: 'error', message: 'Агент нічого не відповів. Перевірте в терміналі, чи працює його модель.' })
  } catch (e) {
    const hasExited = launch && (run.hasExited || live?.closed.aborted)
    await endAgent()
    if (!abort.signal.aborted) {
      const message = hasExited ? `Агент завершив роботу. Перевірте, чи працює команда: ${launch!.command}${launch!.hint ? `\n${launch!.hint}` : ''}` : messageOf(e)
      const needsLogin = launch?.login && (e as { code?: unknown }).code === AUTH_REQUIRED
      emit({ type: 'error', message: needsLogin ? `${message}\nУвійдіть в обліковий запис: виконайте в терміналі «${launch!.login}».` : message })
    }
  } finally {
    current = null
    endUnused()
    emit({ type: 'done' })
  }
}
