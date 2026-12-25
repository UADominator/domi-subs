import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ChatEvent } from '../src/shared/api'
import { settings } from './helpers'

const folder = mkdtempSync(join(tmpdir(), 'domi-acp-'))
let agent: typeof settings.agent
let rules: () => string
vi.mock('electron', () => ({ app: { getPath: () => folder, getVersion: () => '0' } }))
vi.mock('../src/main/settings', () => ({ settings: () => ({ ...settings, agent }), systemPrompt: () => rules() }))
const { answerPermission, endAgent, endUnused, isOurTool, send, stop } = await import('../src/main/acp')

const log = join(folder, 'log')
const use = (scenario: string): void => { agent = { kind: 'custom', command: `node "${resolve('test/fakeAgent.mjs')}" "${log}" ${scenario}` } }
const noted = (key: string): unknown[] =>
  existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => key in e).map((e) => e[key]) : []
async function ask(text: string, session: string | null = null): Promise<string[]> {
  const events: ChatEvent[] = []
  await send(text, session, (e) => events.push(e), async () => ({ text: '' }))
  return events.flatMap((e) => (e.type === 'error' ? [e.message] : []))
}
const isAlive = (pid: number): boolean => { try { return process.kill(pid, 0) } catch { return false } }

beforeEach(() => {
  rmSync(log, { force: true })
  rules = () => 'Old rules'
})
afterEach(endAgent)
afterAll(() => rmSync(folder, { recursive: true, force: true }))

test('only the tools of the editor are recognised', () => {
  for (const title of ['subs_get_state', 'mcp__subs__get_state', 'mcp_subs_get_state', 'subs: get_state', 'subs.get_state']) expect(isOurTool(title), title).toBe(true)
  for (const title of ['rm -rf / # subs_get_state', 'subs_get_state; rm x', 'subs_rm', 'subs_toString', 'other: get_state', '', null, undefined]) expect(isOurTool(title), String(title)).toBe(false)
})

test('a permission is given once, and a refusal never becomes a permission', () => {
  const options = [{ optionId: 'a', name: '', kind: 'allow_always' as const }, { optionId: 'b', name: '', kind: 'allow_once' as const }, { optionId: 'c', name: '', kind: 'reject_once' as const }]
  expect(answerPermission({ options }, true)).toEqual({ outcome: { outcome: 'selected', optionId: 'b' } })
  expect(answerPermission({ options }, false)).toEqual({ outcome: { outcome: 'selected', optionId: 'c' } })
  expect(answerPermission({ options: options.slice(0, 2) }, false)).toEqual({ outcome: { outcome: 'cancelled' } })
})

test('the title of a request does not hide another tool', async () => {
  use('spoofed')
  await ask('Hi')
  expect(noted('answer')).toEqual(['no'])
})

test('a request without a name means the tool that the agent named before', async () => {
  use('named')
  await ask('Hi')
  expect(noted('answer')).toEqual(['yes'])
})

test('an old chat gets the rules again after a start, but not with each message', async () => {
  use('named')
  await ask('One')
  await ask('Two', 'new')
  rules = () => 'New rules'
  await ask('Three', 'new')
  const prompts = noted('prompt') as string[]
  expect(prompts[0]).toContain('Old rules')
  expect(prompts[1]).toBe('Two')
  expect(prompts[2]).toContain('New rules')
})

test('a stop during the start is not lost', async () => {
  use('silent')
  const early = ask('Hi')
  stop()
  expect(await early).toEqual([])
  expect(noted('start')).toEqual([])

  const late = ask('Hi')
  await vi.waitFor(() => expect(noted('start')).toHaveLength(1), 5000)
  stop()
  expect(await late).toEqual([])
})

test('a stop while the old agent ends does not start the new one', async () => {
  use('named')
  await ask('Hi')
  use('silent')
  const next = ask('Hi')
  // The old agent takes much longer to end than this.
  await new Promise((r) => setTimeout(r, 5))
  stop()
  expect(await next).toEqual([])
  expect(noted('start')).toHaveLength(1)
})

test('errors keep their cause', async () => {
  use('limit')
  expect(await ask('Hi')).toEqual(['Internal error: usage limit reached'])
  rules = () => { throw new Error('No file with the rules') }
  expect(await ask('Hi')).toEqual(['No file with the rules'])
})

test('an agent ends when the user chooses another one, and the end waits for the process', async () => {
  use('named')
  await ask('Hi')
  const [pid] = noted('start') as number[]
  endUnused()
  expect(isAlive(pid)).toBe(true)
  agent = { kind: 'claude', command: '' }
  endUnused()
  await endAgent()
  expect(isAlive(pid)).toBe(false)
})
