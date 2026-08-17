/**
 * Desktop capability — Service Provider: the Electron-shell bridge.
 *
 * Implements the `desktop` seam by speaking a tiny JSON-lines protocol over a
 * loopback TCP connection to the desktop shell. The shell is the listener;
 * this provider connects and reconnects with a fixed backoff. While
 * disconnected every request is dropped with a warning (the seam contract says
 * requests never reject for display failures).
 *
 * Wire protocol (one JSON object per line, provider → shell):
 *   { "type": "ready", "pid": number, "hostVersion": string }
 *   { "type": "notify", "title": string, "body"?: string, "tag"?: string }
 *   { "type": "openMainWindow" }
 *   { "type": "quit" }
 *   { "type": "log", "level": "info"|"warn"|"error", "message": string }
 * Shell → provider is keepalive/ack only: `{ "type": "ping" }` (ignored) and
 * unknown frames are logged, never fatal.
 *
 * Loading this plugin requires config.port to be a valid port number — the
 * desktop shell sets DSH_DESKTOP_BRIDGE_HOST / DSH_DESKTOP_BRIDGE_PORT and the
 * overlay maps them into config. Composing the overlay without the shell fails
 * loud at load rather than silently degrading.
 *
 * @module @dsh-desktop/desktop/bridge
 */
import net from 'node:net'
import { DESKTOP_SERVICE } from './seam.js'

export const name = 'desktop-bridge'

/**
 * Create the bridge client. Exported for tests; the plugin wires it into a
 * context in {@link apply}.
 * @param {object} options
 * @param {string} options.host - loopback host of the shell's listener.
 * @param {number} options.port - port of the shell's listener.
 * @param {(level: 'info'|'warn'|'error', message: string) => void} [options.log]
 * @param {() => number} [options.pid] - pid reported in the ready frame (tests stub it).
 * @param {() => string} [options.hostVersion] - dsh version reported in the ready frame.
 * @param {number} [options.reconnectMs] - reconnect backoff (default 2000).
 * @param {() => net.Socket} [options.createSocket] - socket factory (tests inject a fake).
 * @returns {{
 *   send: (frame: object) => void,
 *   connect: () => void,
 *   close: () => void,
 *   readonly connected: boolean,
 * }}
 */
export function createBridgeClient({
  host,
  port,
  log = () => {},
  pid = () => process.pid,
  hostVersion = () => 'unknown',
  reconnectMs = 2000,
  createSocket = () => net.createConnection({ host, port }),
}) {
  /** @type {net.Socket | null} */
  let socket = null
  let disposed = false
  let timer = null
  let connected = false
  /** Decode state: carries a frame torn across TCP chunks to the next one. */
  let decodeState = { rest: '' }

  const teardown = () => {
    if (socket) {
      socket.removeAllListeners()
      socket.destroy()
      socket = null
    }
    connected = false
    // A partial frame from the old connection must not leak into the next one.
    decodeState = { rest: '' }
  }

  const connect = () => {
    if (disposed || socket) return
    const sock = createSocket()
    socket = sock
    sock.on('connect', () => {
      connected = true
      log('info', `desktop bridge connected to ${host}:${port}`)
      send({ type: 'ready', pid: pid(), hostVersion: hostVersion() })
    })
    sock.on('data', (chunk) => {
      for (const frame of decodeFrames(chunk, decodeState)) {
        if (frame.type === 'ping') continue
        log('warn', `desktop bridge: ignoring unknown shell frame ${JSON.stringify(frame)}`)
      }
    })
    const reconnect = () => {
      if (disposed) return
      teardown()
      log('warn', 'desktop bridge disconnected, reconnecting')
      timer = setTimeout(connect, reconnectMs)
    }
    sock.on('close', reconnect)
    sock.on('error', (error) => {
      log('error', `desktop bridge socket error: ${String(error)}`)
      reconnect()
    })
  }

  const send = (frame) => {
    if (!connected || !socket) {
      log('warn', `desktop bridge: frame dropped while disconnected: ${JSON.stringify(frame)}`)
      return
    }
    socket.write(`${JSON.stringify(frame)}\n`)
  }

  const close = () => {
    disposed = true
    if (timer) clearTimeout(timer)
    teardown()
  }

  return { send, connect, close, get connected() { return connected } }
}

/**
 * Split a UTF-8 chunk into newline-delimited JSON frames.
 *
 * Frames on the wire are newline-terminated (`JSON.stringify(frame) + '\n'`),
 * but TCP does not respect frame boundaries: one chunk may hold several
 * frames, or one frame may be split across chunks (a torn tail with no
 * newline yet). Pass the same `state` object on every call so a torn tail is
 * carried over to the next chunk; the bridge client does this per connection
 * and clears the buffer on reconnect. Without a `state` the call is a
 * stateless convenience that also parses a complete trailing line which
 * simply lacks its newline (backwards compatible with earlier usage); a torn
 * tail is dropped in that mode.
 *
 * @param {Buffer | string} chunk
 * @param {{ rest?: string }} [state] - mutable carry-over buffer for a torn tail.
 * @returns {object[]} complete frames parsed from this chunk.
 */
export function decodeFrames(chunk, state = null) {
  const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk
  const frames = []
  const segments = `${state?.rest ?? ''}${text}`.split('\n')
  const tail = segments.pop() ?? ''
  for (const segment of segments) {
    const trimmed = segment.trim()
    if (!trimmed) continue
    try {
      frames.push(JSON.parse(trimmed))
    } catch {
      // Tolerate a garbage line: the wire is ours, but a bad peer must not
      // kill the host.
    }
  }
  const emitTail = () => {
    const trimmed = tail.trim()
    if (!trimmed) return false
    try {
      frames.push(JSON.parse(trimmed))
      return true
    } catch {
      return false
    }
  }
  if (state) {
    // Stateful mode: keep a torn tail for the next chunk; a complete frame
    // that merely lacks its trailing newline is emitted and the buffer reset.
    state.rest = emitTail() ? '' : tail
  } else {
    // Stateless convenience: emit the tail when it is complete, else drop it.
    emitTail()
  }
  return frames
}

/**
 * The cordis function plugin.
 * @param {import('@deepseek-ai/cordis').Context} ctx - cordis context.
 * @param {{ host?: string, port?: number }} config - from the overlay row.
 */
export function apply(ctx, config) {
  const host = config?.host
  const port = config?.port
  if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(
      `desktop-bridge: config.port must be a valid port number, got ${JSON.stringify(port)} — `
      + 'the desktop shell sets DSH_DESKTOP_BRIDGE_PORT and the desktop-overlay.yml maps it; '
      + 'do not compose this overlay without the shell',
    )
  }
  if (typeof host !== 'string' || host.length === 0) {
    throw new Error(`desktop-bridge: config.host must be a non-empty string, got ${JSON.stringify(host)}`)
  }

  const log = (level, message) => ctx.logger?.[level]?.(message)
  const client = createBridgeClient({ host, port, log })
  client.connect()

  ctx.provide(DESKTOP_SERVICE, {
    notify: async (options) => {
      client.send({ type: 'notify', ...options })
    },
    openMainWindow: async () => {
      client.send({ type: 'openMainWindow' })
    },
    quit: async () => {
      client.send({ type: 'quit' })
    },
  })

  ctx.on('dispose', () => client.close())
}
