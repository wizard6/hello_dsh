/**
 * The loopback listener the desktop plugins connect to. One JSON object per
 * line, provider → shell; the shell only ever sends `{ "type": "ping" }`
 * (ignored by the plugin) — this side is a pure receiver plus close().
 * @module dsh-desktop/main/bridge-server
 */
import net from 'node:net'

export interface BridgeFrame {
  type: string
  [key: string]: unknown
}

export interface BridgeServer {
  port: number
  close: () => Promise<void>
  onMessage: (handler: (frame: BridgeFrame) => void) => void
}

/**
 * Start the bridge listener on an OS-picked loopback port.
 * @param log - diagnostic sink.
 */
export function createBridgeServer(log: (message: string) => void): Promise<BridgeServer> {
  return new Promise((resolve, reject) => {
    const handlers: Array<(frame: BridgeFrame) => void> = []
    const sockets = new Set<net.Socket>()
    const server = net.createServer((socket) => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
      socket.setEncoding('utf8')
      let buffer = ''
      socket.on('data', (chunk: string) => {
        buffer += chunk
        let newline: number
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline).trim()
          buffer = buffer.slice(newline + 1)
          if (!line) continue
          try {
            const frame = JSON.parse(line) as BridgeFrame
            for (const handler of handlers) {
              try {
                handler(frame)
              } catch (error) {
                log(`bridge handler error: ${String(error)}`)
              }
            }
          } catch {
            log('bridge: dropped a non-JSON line from the plugin')
          }
        }
      })
      socket.on('error', () => {
        socket.destroy()
      })
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('bridge server: no TCP address after listen'))
        return
      }
      log(`desktop bridge listening on 127.0.0.1:${address.port}`)
      resolve({
        port: address.port,
        close: () =>
          new Promise<void>((done) => {
            for (const socket of sockets) socket.destroy()
            sockets.clear()
            server.close(() => done())
          }),
        onMessage: (handler) => handlers.push(handler),
      })
    })
  })
}
