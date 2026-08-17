/**
 * Dev helper: a fake desktop shell listener. Prints every JSON frame the
 * bridge provider sends and answers nothing but pings — enough to verify the
 * desktop overlay loads and the bridge handshake fires without Electron.
 *
 *   node scripts/fake-shell.mjs [port]
 * @module dsh-desktop/scripts/fake-shell
 */
import net from 'node:net'

const port = Number(process.argv[2] ?? 43999)

const server = net.createServer((socket) => {
  console.log(`[fake-shell] plugin connected (${socket.remoteAddress}:${socket.remotePort})`)
  socket.setEncoding('utf8')
  let buffer = ''
  socket.on('data', (chunk) => {
    buffer += chunk
    let newline
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (!line) continue
      console.log(`[fake-shell] << ${line}`)
    }
  })
  socket.on('close', () => console.log('[fake-shell] plugin disconnected'))
  socket.on('error', () => socket.destroy())
})

server.listen(port, '127.0.0.1', () => {
  console.log(`[fake-shell] listening on 127.0.0.1:${port}`)
  console.log('set DSH_DESKTOP_BRIDGE_HOST=127.0.0.1 and DSH_DESKTOP_BRIDGE_PORT=%d before starting dsh', port)
})

process.on('SIGINT', () => {
  server.close(() => process.exit(0))
})
