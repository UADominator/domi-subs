import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const [, , log, scenario] = process.argv
const note = (event) => appendFileSync(log, `${JSON.stringify(event)}\n`)
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
const update = (sessionId, value) => send({ method: 'session/update', params: { sessionId, update: value } })
const options = [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }]
let promptId

note({ start: process.pid })
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params, result } = JSON.parse(line)
  if (method === 'initialize') {
    if (scenario !== 'silent') send({ id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true }, sessionCapabilities: { resume: {} } } } })
  } else if (method === 'session/new') send({ id, result: { sessionId: 'new' } })
  else if (method === 'session/resume') send({ id, result: {} })
  else if (method === 'session/prompt') {
    note({ prompt: params.prompt[0].text })
    if (scenario === 'limit') { send({ id, error: { code: -32603, message: 'Internal error', data: { details: 'usage limit reached' } } }); return }
    promptId = id
    const call = { toolCallId: '1', name: 'subs_get_lines', title: 'Read lines' }
    if (scenario === 'named') update(params.sessionId, { sessionUpdate: 'tool_call', ...call })
    const toolCall = scenario === 'named' ? { toolCallId: '1' } : { toolCallId: '2', name: 'bash', title: 'subs_get_state' }
    send({ id: 'ask', method: 'session/request_permission', params: { sessionId: params.sessionId, toolCall, options } })
  } else if (id === 'ask') {
    note({ answer: result.outcome.optionId })
    send({ id: promptId, result: { stopReason: 'end_turn' } })
  }
})
