/**
 * Build the shell-owned toolbox page from the plugin HTML template, then
 * rewrite the page script to talk to the desktop preload bridge instead of
 * same-origin fetch / main-window localStorage.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { toolboxPageHtml } from '../plugins/desktop/src/toolbox.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'src', 'renderer')
const outFile = path.join(outDir, 'toolbox.html')

let html = toolboxPageHtml()

html = html.replace(
  "const API = '/api/dsh-desktop/toolbox'",
  "const API = '/api/dsh-desktop/toolbox'\n  const bridge = window.dshToolbox",
)

html = html.replace(
  `async function api(path, options) {
    const res = await fetch(path, options)
    return res.json()
  }`,
  `async function api(path, options = {}) {
    if (!bridge || typeof bridge.request !== 'function') {
      throw new Error('桌面桥未就绪（请从 DeepSeek Harness Desktop 打开工具箱）')
    }
    return bridge.request({
      method: options.method || 'GET',
      path,
      headers: options.headers || undefined,
      body: options.body || undefined,
    })
  }`,
)

html = html.replace(
  `function currentSessionId() {
    try {
      const parsed = JSON.parse(localStorage.getItem('dsh.sessions.current') || 'null')
      return typeof parsed?.sessionId === 'string' ? parsed.sessionId : ''
    } catch { return '' }
  }`,
  `async function currentSessionId() {
    try {
      if (!bridge || typeof bridge.getSessionId !== 'function') return ''
      const sid = await bridge.getSessionId()
      return typeof sid === 'string' ? sid : ''
    } catch { return '' }
  }`,
)

html = html.replace(
  'const sid = currentSessionId()',
  'const sid = await currentSessionId()',
)

html = html.replace(
  `window.addEventListener('storage', (event) => {
    if (event.key === 'dsh.sessions.current') { listSig = ''; void load() }
  })
  load()`,
  'load()',
)

if (!html.includes('window.dshToolbox') || html.includes("localStorage.getItem('dsh.sessions.current')")) {
  console.error('rewrite failed — refuse to write a broken toolbox page')
  process.exit(1)
}

fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(outFile, html)
console.log(`wrote ${outFile} (${html.length} bytes)`)
