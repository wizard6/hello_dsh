import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../src/notify.js'

function fakeCtx() {
  const listeners = new Map()
  const desktop = { notified: [], openMainWindow: 0, quit: 0 }
  desktop.notify = async (options) => desktop.notified.push(options)
  const ctx = {
    desktop,
    on(event, listener) {
      listeners.set(event, listener)
    },
    // The notify plugin declares inject: ['desktop']; cordis would not load it
    // without the service. Here we assert the wiring contract directly.
    assertInject() {
      assert.equal(inject.length, 1)
      assert.equal(inject[0], 'desktop')
    },
  }
  return { ctx, listeners, desktop }
}

// Import the module namespace to read `inject` and `name`.
const module = await import('../src/notify.js')
const { inject, name } = module

test('notify plugin: name and inject contract', () => {
  assert.equal(name, 'desktop-notify')
  assert.deepEqual(inject, ['desktop'])
})

test('notify plugin: fires a native notification on a completed turn', async () => {
  const { ctx, listeners, desktop } = fakeCtx()
  apply(ctx)
  const handler = listeners.get('session/event')
  assert.ok(handler, 'subscribes to session/event')
  handler({ id: 'sess-1' }, { type: 'turn/end', data: { turn: 3, reason: { kind: 'completed' } } })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(desktop.notified.length, 1)
  assert.deepEqual(desktop.notified[0], {
    title: '任务完成',
    body: '会话 sess-1 第 3 轮回答已完成',
    tag: 'turn-sess-1-3',
  })
})

test('notify plugin: ignores non-completed turn ends and unrelated events', async () => {
  const { ctx, listeners, desktop } = fakeCtx()
  apply(ctx)
  const handler = listeners.get('session/event')
  handler({ id: 's' }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } } })
  handler({ id: 's' }, { type: 'turn/end', data: { turn: 2, reason: { kind: 'error', error: { message: 'x', code: 'E' } } } })
  handler({ id: 's' }, { type: 'user/message', data: {} })
  handler(undefined, undefined)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(desktop.notified.length, 0)
})
