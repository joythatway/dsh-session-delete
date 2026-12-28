import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const dir = fileURLToPath(new URL('../', import.meta.url))
const plugin = await import(pathToFileURL(dir + 'index.js').href)

// Fake AgentRegistry whose handle disposal releases the session write lease.
const disposed = []
class FakeAgents {
  constructor() { this.live = new Map() }
  async resume(options) {
    const { id, header = {} } = options
    const handle = {
      agent: { id, session: { header: { id, ...header } } },
      dispose: async () => { this.live.delete(id); disposed.push(id) },
    }
    this.live.set(id, handle.agent)
    return handle
  }
  async create() { throw new Error('not used') }
  async createFromData() { throw new Error('not used') }
  get(id) { return this.live.get(id) }
}

const agents = new FakeAgents()
const deletions = []
const deleteSession = async (sessionId) => {
  deletions.push(sessionId)
  if (agents.live.has(sessionId)) {
    const error = new Error(`session '${sessionId}' is owned by a live writer`)
    error.name = 'SessionAlreadyOwnedError'
    throw error
  }
  if (sessionId === 'session-test-missing') {
    const error = new Error('no such session')
    error.name = 'WorkspaceUnknownSessionError'
    throw error
  }
  return [sessionId]
}

let route
plugin.apply({
  effect(fn) { return fn() },
  inject(deps, callback) {
    assert.deepEqual(Array.from(deps), ['agents'])
    return callback({ agents, effect(fn) { return fn() }, logger: { warn() {} } })
  },
  get(name) { return name === 'agents' ? agents : undefined },
  logger: { warn() {} },
  webServer: { register(r) { route = r; return () => {} } },
  workspaceRegistry: { deleteSession },
})

function mockReq(body, { method = 'POST', ct = 'application/json' } = {}) {
  let sent = false
  return {
    method,
    headers: { 'content-type': ct },
    resume() {},
    async *[Symbol.asyncIterator]() {
      if (!sent) { sent = true; yield Buffer.from(body) }
    },
  }
}
function mockRes() {
  return {
    statusCode: 200, headers: {}, body: '',
    setHeader(k, v) { this.headers[k] = v },
    end(chunk) { if (chunk) this.body += chunk.toString() },
  }
}
async function call(body, opts, peer = { principal: { kind: 'owner' } }) {
  const res = mockRes()
  await route.handler(mockReq(typeof body === 'string' ? body : JSON.stringify(body), opts), res, peer)
  return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null, headers: res.headers }
}

test('host route: validation, owner gate, live-Agent release and retry', async () => {
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, '/session-delete/delete')
  assert.equal(route.auth, 'required')

  // An Agent resumed while the plugin is loaded is captured.
  await agents.resume({ id: 'session-test-live' })
  let result = await call({ sessionId: 'session-test-live' })
  assert.equal(result.status, 200, JSON.stringify(result))
  assert.deepEqual(result.json, { ok: true, deleted: ['session-test-live'] })
  assert.equal(deletions.filter(id => id === 'session-test-live').length, 2)
  assert.deepEqual(disposed, ['session-test-live'])

  // Subagent descendants are disposed deepest first; unrelated Agents stay live.
  disposed.length = 0
  agents.live.clear()
  await agents.resume({ id: 'session-test-root', header: { delegationDepth: 0 } })
  await agents.resume({ id: 'session-test-child', header: { parentSession: 'session-test-root', origin: 'subagent', delegationDepth: 1 } })
  await agents.resume({ id: 'session-test-grandchild', header: { parentSession: 'session-test-child', origin: 'subagent', delegationDepth: 2 } })
  await agents.resume({ id: 'session-test-unrelated' })
  result = await call({ sessionId: 'session-test-root' })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.deleted, ['session-test-root'])
  assert.deepEqual(disposed.slice().sort(), ['session-test-child', 'session-test-grandchild', 'session-test-root'])
  assert.ok(disposed.indexOf('session-test-grandchild') < disposed.indexOf('session-test-child'))
  assert.ok(disposed.indexOf('session-test-child') < disposed.indexOf('session-test-root'))
  assert.equal(agents.live.has('session-test-unrelated'), true)

  // A live writer with no captured handle yields the ownership error.
  agents.live.set('session-test-ghost', { id: 'session-test-ghost' })
  result = await call({ sessionId: 'session-test-ghost' })
  assert.equal(result.status, 409)
  assert.equal(result.json.ok, false)
  assert.equal(result.json.name, 'SessionAlreadyOwnedError')

  // Owner gate and input validation.
  result = await call({ sessionId: 'session-test-ok' }, {}, { principal: { kind: 'guest' } })
  assert.equal(result.status, 403)
  result = await call({ sessionId: 'session-test-ok' }, { method: 'GET' })
  assert.equal(result.status, 405)
  assert.equal(result.headers.allow, 'POST')
  result = await call({ sessionId: 'session-test-ok' }, { ct: 'text/plain' })
  assert.equal(result.status, 415)
  result = await call('not json')
  assert.equal(result.status, 400)
  result = await call({ sessionId: 42 })
  assert.equal(result.status, 400)
  result = await call({ sessionId: 'session-test-missing' })
  assert.equal(result.status, 409)
  assert.equal(result.json.name, 'WorkspaceUnknownSessionError')
  result = await call({ sessionId: 'session-test-ok' })
  assert.equal(result.status, 200)
})
