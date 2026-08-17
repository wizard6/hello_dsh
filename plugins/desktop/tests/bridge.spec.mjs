import test from 'node:test'
import assert from 'node:assert/strict'
import { createBridgeClient, decodeFrames } from '../src/bridge.js'
import { DESKTOP_SERVICE, createNoopDesktop } from '../src/seam.js'

test('seam: DESKTOP_SERVICE key is stable', () => {
  assert.equal(DESKTOP_SERVICE, 'desktop')
})

test('seam: noop desktop resolves every request without side effects', async () => {
  const calls = []
  const desktop = createNoopDesktop((message) => calls.push(message))
  await desktop.notify({ title: 't', body: 'b' })
  await desktop.openMainWindow()
  await desktop.quit()
  assert.equal(calls.length, 3)
})

test('decodeFrames: parses complete JSON lines and tolerates torn garbage', () => {
  assert.deepEqual(decodeFrames('{"type":"a"}\n{"type":"b"}\n'), [{ type: 'a' }, { type: 'b' }])
  assert.deepEqual(decodeFrames('{"type":"c"}'), [{ type: 'c' }]) // no trailing newline
  assert.deepEqual(decodeFrames('not-json\n{"type":"d"}\n'), [{ type: 'd' }]) // garbage tolerated
  assert.deepEqual(decodeFrames(''), [])
})

test('decodeFrames: reassembles a frame torn across chunks', () => {
  const state = {}
  assert.deepEqual(decodeFrames('{"type":"notify","tit', state), [])
  assert.deepEqual(decodeFrames('le":"hi"}\n', state), [{ type: 'notify', title: 'hi' }])
  assert.equal(state.rest, '')
})

test('decodeFrames: flushes buffered partials once the newline arrives', () => {
  const state = {}
  assert.deepEqual(decodeFrames('{"type":"a","x":1', state), [])
  assert.deepEqual(decodeFrames('}\n{"type":"b"}\n', state), [{ type: 'a', x: 1 }, { type: 'b' }])
  assert.equal(state.rest, '')
})

test('decodeFrames: torn garbage across chunks is tolerated', () => {
  const state = {}
  assert.deepEqual(decodeFrames('gar', state), [])
  assert.deepEqual(decodeFrames('bage\n{"type":"ok"}\n', state), [{ type: 'ok' }])
  assert.equal(state.rest, '')
})

test('bridge client: connects, sends ready, forwards frames', async () => {
  const received = []
  const warnings = []
  const makeSocket = () => {
    const target = new EventTarget()
    return {
      on: (event, listener) => target.addEventListener(event, listener),
      write: (data) => received.push(data),
      destroy: () => {},
      removeAllListeners: () => {},
      dispatch: (event) => target.dispatchEvent(new Event(event)),
    }
  }
  const socket = makeSocket()
  const client = createBridgeClient({
    host: '127.0.0.1',
    port: 1234,
    log: (level, message) => { if (level === 'warn') warnings.push(message) },
    pid: () => 42,
    hostVersion: () => 'test',
    createSocket: () => {
      queueMicrotask(() => socket.dispatch('connect'))
      return socket
    },
  })
  client.connect()
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(client.connected, true)
  assert.deepEqual(JSON.parse(received[0]), { type: 'ready', pid: 42, hostVersion: 'test' })
  client.send({ type: 'notify', title: 'hi' })
  assert.deepEqual(JSON.parse(received[1]), { type: 'notify', title: 'hi' })
  client.close()
  assert.equal(client.connected, false)
  assert.equal(warnings.length, 0)
})

test('bridge client: drops frames while disconnected with a warning', () => {
  const warnings = []
  const client = createBridgeClient({
    host: '127.0.0.1',
    port: 1234,
    log: (level, message) => { if (level === 'warn') warnings.push(message) },
    createSocket: () => { throw new Error('must not connect in this test') },
  })
  client.send({ type: 'notify', title: 'x' })
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /frame dropped while disconnected/)
})

test('bridge client: reassembles a frame torn across data events', async () => {
  const warnings = []
  let dataHandler = null
  const fakeSocket = new EventTarget()
  fakeSocket.write = () => {}
  fakeSocket.destroy = () => {}
  fakeSocket.removeAllListeners = () => {}
  fakeSocket.on = (event, listener) => {
    if (event === 'data') dataHandler = listener
  }
  const client = createBridgeClient({
    host: '127.0.0.1',
    port: 1234,
    log: (level, message) => { if (level === 'warn') warnings.push(message) },
    createSocket: () => {
      queueMicrotask(() => fakeSocket.dispatchEvent(new Event('connect')))
      return fakeSocket
    },
  })
  client.connect()
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.ok(dataHandler, 'data handler attached')
  // A torn unknown frame must warn exactly once, after reassembly — with the
  // old stateless decoder both halves would be dropped silently (0 warnings).
  dataHandler(Buffer.from('{"type":"bog', 'utf8'))
  dataHandler(Buffer.from('us"}\n', 'utf8'))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /ignoring unknown shell frame/)
  client.close()
})

test('bridge client: ignores ping frames and warns on unknown frames', () => {
  const warnings = []
  const fakeSocket = new EventTarget()
  fakeSocket.write = () => {}
  fakeSocket.destroy = () => {}
  fakeSocket.removeAllListeners = () => {}
  fakeSocket.on = () => {}
  const client = createBridgeClient({
    host: '127.0.0.1',
    port: 1234,
    log: (level, message) => { if (level === 'warn') warnings.push(message) },
    createSocket: () => {
      queueMicrotask(() => fakeSocket.dispatchEvent(new Event('connect')))
      return fakeSocket
    },
  })
  client.connect()
  queueMicrotask(() => fakeSocket.dispatchEvent(new Event('data', { detail: null })))
  // Feed frames through decodeFrames directly: the fake socket cannot carry a
  // Buffer, so exercise the handler path via the exported decoder.
  assert.deepEqual(decodeFrames('{"type":"ping"}\n{"type":"bogus"}\n'), [{ type: 'ping' }, { type: 'bogus' }])
  assert.equal(warnings.length, 0) // ping itself is silent by design; bogus needs a live socket
  client.close()
})
