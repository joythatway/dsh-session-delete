import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const dir = fileURLToPath(new URL('../', import.meta.url))

// Minimal React stub: enough to run the plugin's functional components and
// inspect the tree without installing React or loading any Harness Client package.
const ReactStub = {
  Fragment: Symbol('Fragment'),
  createElement(type, props, ...children) {
    return { type, props: props || {}, children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false) }
  },
  useCallback(fn) { return fn },
  useEffect() {},
  useRef(v) { return { current: v } },
  useState(v) { return [v, () => {}] },
  useSyncExternalStore(_sub, get) { return get() },
}

function render(node) {
  if (node === null || node === undefined || node === false) return null
  if (Array.isArray(node)) return node.map(render)
  if (typeof node !== 'object') return node
  if (typeof node.type === 'function') return render(node.type({ ...node.props, children: node.children }))
  return { ...node, children: node.children.map(render) }
}
function text(node) {
  if (node === null || node === undefined || typeof node !== 'object') return node || ''
  if (Array.isArray(node)) return node.map(text).join('')
  return node.children.map(text).join('')
}
function findButton(node, predicate) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const n of node) { const hit = findButton(n, predicate); if (hit) return hit }
    return null
  }
  if (node.type === 'button' && predicate(node.props)) return node
  return findButton(node.children, predicate)
}

test('client: confirmation dialog, current-session guard, request and refresh', async () => {
  const fetchCalls = []
  let refreshCalls = 0
  let currentKey = 'session-test-current'
  let contribution
  let overlay
  let dictionaries
  const sandbox = {
    AbortController, setTimeout, clearTimeout,
    fetch: async (url, init) => {
      fetchCalls.push({ url, init })
      return { ok: true, status: 200, json: async () => ({ ok: true, deleted: ['session-test-abc'] }) }
    },
    window: { __ModuleLoader__: { load(def) { sandbox.definition = def } } },
  }
  vm.runInNewContext(fs.readFileSync(dir + 'client.js', 'utf8'), sandbox)
  assert.equal(sandbox.definition.id, '@joythatway/dsh-session-delete')
  const client = sandbox.definition.factory((id) => {
    if (id === 'react') return ReactStub
    throw new Error('unexpected import ' + id)
  })
  assert.deepEqual(Array.from(client.inject), ['slots', 'locale', 'contextMenus', 'uiSession', 'sessions'])

  client.apply({
    effect(fn) { return fn() },
    sessions: { async refresh() { refreshCalls++ } },
    locale: {
      register(ns, dicts) { assert.equal(ns, 'session-delete'); dictionaries = dicts; return () => {} },
      bind() {
        return (key, vars = {}) => {
          let value = (dictionaries.zh && dictionaries.zh[key]) || key
          for (const [k, v] of Object.entries(vars)) value = value.replaceAll('{' + k + '}', String(v))
          return value
        }
      },
    },
    contextMenus: { register(c) { contribution = c; return () => {} } },
    slots: {
      inject(name, cb) { assert.equal(name, 'shell.overlay'); return cb() },
      register(opts, comp) { assert.equal(opts.name, 'shell.overlay'); overlay = { opts, comp }; return () => {} },
    },
    uiSession: { adapter: { current: { getSnapshot() { return { key: currentKey } } } } },
  })

  assert.equal(contribution.id, 'session.delete')
  assert.equal(contribution.target, 'session')
  assert.equal(overlay.opts.id, 'session-delete.dialog')
  assert.equal(overlay.opts.locale, 'session-delete')
  const action = contribution.resolve({ sessionId: 'session-test-abc', displayTitle: '测试会话' })[0]
  assert.equal(action.label, '删除会话…')
  assert.equal(action.danger, true)

  // The dialog target becomes the current session while it is open:
  // confirming must re-check and refuse without sending a request.
  action.run()
  let tree = render(overlay.comp({}))
  assert.match(text(tree), /永久删除会话？/)
  assert.match(text(tree), /测试会话/)
  currentKey = 'session-test-abc'
  const danger = findButton(tree, p => String(p.className).includes('dsh-sd-btn-danger'))
  await danger.props.onClick()
  assert.equal(fetchCalls.length, 0)
  assert.match(text(render(overlay.comp({}))), /当前会话无法删除/)

  // Back to a non-current target: confirm sends the request, closes and refreshes.
  currentKey = 'session-test-current'
  action.run()
  tree = render(overlay.comp({}))
  assert.match(text(tree), /附件对象/)
  const danger2 = findButton(tree, p => String(p.className).includes('dsh-sd-btn-danger'))
  await danger2.props.onClick()
  assert.equal(fetchCalls.length, 1)
  assert.equal(fetchCalls[0].url, '/session-delete/delete')
  assert.equal(fetchCalls[0].init.method, 'POST')
  assert.deepEqual(JSON.parse(fetchCalls[0].init.body), { sessionId: 'session-test-abc' })
  assert.ok(fetchCalls[0].init.signal)
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(refreshCalls, 1)
  assert.equal(render(overlay.comp({})), null)
})
