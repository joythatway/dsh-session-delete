/**
 * Host half of the session-delete bundle.
 *
 * Exposes one owner-only HTTP endpoint for the Client menu. The endpoint calls
 * the Host's existing workspace registry deletion path, so DSH stops the
 * session's running work, releases its live Agent, deletes its stored history
 * (including subagent and side-conversation descendants), and removes its
 * workspace, archive, and pin references.
 */

const DELETE_PATH = '/session-delete/delete'
const MAX_BODY_BYTES = 8 * 1024
const HANDLES_KEY = Symbol.for('@joythatway/dsh-session-delete.agent-handles')
const WRAPPED_KEY = Symbol.for('@joythatway/dsh-session-delete.agent-handles-wrapped')

/**
 * A live DSH Agent owns the session's write lease until its AgentHandle is
 * disposed. Session-controller agents live for the Host run, so a session
 * opened in the current run blocks the registry's delete reservation. Capture
 * the handles when Agents are created/resumed so deletion can release only
 * the affected Agent(s) before retrying the normal registry deletion.
 *
 * The map is process-wide so a plugin reload does not forget live Agents.
 */
function capturedHandles() {
  let handles = globalThis[HANDLES_KEY]
  if (!(handles instanceof Map)) {
    handles = new Map()
    Object.defineProperty(globalThis, HANDLES_KEY, { value: handles, configurable: true })
  }
  return handles
}

/** Wrap AgentRegistry create/resume methods until the returned disposer runs. */
function installAgentHandleCapture(agents) {
  const handles = capturedHandles()
  const proto = Object.getPrototypeOf(agents)
  if (proto === null) return () => {}
  const restores = []
  for (const name of ['create', 'resume', 'createFromData']) {
    const original = proto[name]
    if (typeof original !== 'function' || original[WRAPPED_KEY] === true) continue
    const wrapper = async function captureDshSessionDeleteHandles(...args) {
      const handle = await original.apply(this, args)
      try {
        if (handle !== null && typeof handle === 'object'
          && typeof handle.dispose === 'function'
          && handle.agent !== undefined && typeof handle.agent.id === 'string') {
          handles.set(handle.agent.id, handle)
        }
      } catch (_error) {
        // Capture is best-effort; the registry deletion still runs.
      }
      return handle
    }
    Object.defineProperty(wrapper, WRAPPED_KEY, { value: true })
    try {
      proto[name] = wrapper
      if (proto[name] === wrapper) restores.push([name, original, wrapper])
    } catch (_error) {
      // A non-writable prototype leaves capture unavailable; deletion still works for cold sessions.
    }
  }
  return () => {
    for (const [name, original, wrapper] of restores.reverse()) {
      try {
        if (proto[name] === wrapper) proto[name] = original
      } catch (_error) {
        // Restoring is best-effort during teardown.
      }
    }
  }
}

/**
 * Dispose captured Agents for the root session and its subagent/side
 * descendants, deepest first. Only called after the registry reported the
 * session as writer-owned, so unrelated Agents are never touched.
 */
async function releaseBlockingAgents(rootId, ctx, handles) {
  const selected = new Set([rootId])
  let grew = true
  while (grew) {
    grew = false
    for (const [id, handle] of handles) {
      if (selected.has(id)) continue
      const header = handle?.agent?.session?.header
      const parent = header?.parentSession
      if (typeof parent === 'string' && selected.has(parent)
        && (header.origin === 'subagent' || header.origin === 'side')) {
        selected.add(id)
        grew = true
      }
    }
  }
  const depthOf = (id) => {
    const depth = handles.get(id)?.agent?.session?.header?.delegationDepth
    return typeof depth === 'number' ? depth : 0
  }
  const ordered = [...selected].sort((a, b) => depthOf(b) - depthOf(a))
  const liveAgents = typeof ctx.get === 'function' ? ctx.get('agents') : ctx.agents
  let released = 0
  for (const id of ordered) {
    const handle = handles.get(id)
    if (handle === undefined) continue
    try {
      await handle.dispose()
      released++
      if (liveAgents !== undefined && liveAgents.get(id) === undefined) handles.delete(id)
    } catch (_error) {
      // Keep the handle in the map so a later retry can try again.
    }
  }
  return released
}

/** Run the registry deletion, releasing same-process live Agents once if needed. */
async function deleteSessionWithRelease(ctx, sessionId) {
  try {
    return await ctx.workspaceRegistry.deleteSession(sessionId)
  } catch (error) {
    if (errorNameOf(error) !== 'SessionAlreadyOwnedError') throw error
    const released = await releaseBlockingAgents(sessionId, ctx, capturedHandles())
    if (released === 0) throw error
    return await ctx.workspaceRegistry.deleteSession(sessionId)
  }
}

/** JSON response without caching. */
function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** Collect a bounded request body as UTF-8 text; drain and return null past the limit. */
async function readBoundedBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.byteLength
    if (size > MAX_BODY_BYTES) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

/** Parse and validate one delete request body. */
function parseDeleteBody(text) {
  let body
  try {
    body = JSON.parse(text)
  } catch (_error) {
    return null
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const sessionId = body.sessionId
  if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > 256) return null
  return { sessionId }
}

/** Error name for a failed registry deletion; never includes request input. */
function errorNameOf(error) {
  if (error !== null && typeof error === 'object' && typeof error.name === 'string' && error.name !== '') {
    return error.name
  }
  return 'Error'
}

/** Error message safe to show to the local owner. */
function errorMessageOf(error) {
  if (error instanceof Error) return error.message
  return String(error)
}

export const inject = ['workspaceRegistry', 'webServer']

export function apply(ctx) {
  // Optional: the delete route still works without an Agent registry, just
  // without automatic release of Agents opened in this Host run.
  ctx.inject(['agents'], (agentCtx) => {
    agentCtx.effect(() => {
      try {
        return installAgentHandleCapture(agentCtx.agents)
      } catch (error) {
        agentCtx.logger?.warn?.(`session-delete: could not capture Agent handles: ${String(error)}`)
        return () => {}
      }
    }, 'session-delete: capture Agent handles')
  })

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: DELETE_PATH,
    handler: async (req, res, peer) => {
      if (peer?.principal?.kind !== 'owner') {
        sendJson(res, 403, { ok: false, name: 'ForbiddenError', message: 'owner access required' })
        return
      }
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const essence = String(req.headers['content-type'] ?? '').split(';', 1)[0]?.trim().toLowerCase()
      if (essence !== 'application/json') {
        sendJson(res, 415, { ok: false, name: 'UnsupportedMediaTypeError', message: 'content-type must be application/json' })
        return
      }
      let text
      try {
        text = await readBoundedBody(req)
      } catch (_error) {
        sendJson(res, 400, { ok: false, name: 'BadRequestError', message: 'request body unreadable' })
        return
      }
      if (text === null) {
        sendJson(res, 413, { ok: false, name: 'PayloadTooLargeError', message: 'request body is too large' })
        return
      }
      const parsed = parseDeleteBody(text)
      if (parsed === null) {
        sendJson(res, 400, { ok: false, name: 'BadRequestError', message: 'request body must be JSON with a string "sessionId"' })
        return
      }
      try {
        const deleted = await deleteSessionWithRelease(ctx, parsed.sessionId)
        sendJson(res, 200, { ok: true, deleted })
      } catch (error) {
        sendJson(res, 409, { ok: false, name: errorNameOf(error), message: errorMessageOf(error) })
      }
    },
  }), 'session-delete: POST /session-delete/delete')
}
