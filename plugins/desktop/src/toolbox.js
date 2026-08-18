/**
 * Desktop capability — Consumer: the toolbox JSON API for the desktop shell.
 *
 * The dockable toolbox *window* is owned by the Electron shell (local HTML +
 * IPC). This plugin only mounts the JSON API over `ctx.toolbox`:
 *
 *   GET    /api/dsh-desktop/toolbox?session=…    → { ok, tools[], workspace }
 *   POST   /api/dsh-desktop/toolbox/run    → { ok, … }
 *   PUT    /api/dsh-desktop/toolbox/save   → { ok, … }
 *   DELETE /api/dsh-desktop/toolbox/remove?name=&scope=&workspace= → { ok, … }
 *   POST   /api/dsh-desktop/toolbox/open-desktop → { ok }
 *   POST   /api/dsh-desktop/toolbox/example → { ok, installed[] }
 *
 * The routes are thin adapters over the toolbox service; every payload is
 * JSON-safe and carries the service's `error` on domain failures. Pure helpers
 * are exported for tests. `toolboxPageHtml` remains the HTML template the
 * shell build rewrites into `src/renderer/toolbox.html`.
 *
 * @module @dsh-desktop/desktop/toolbox
 */

import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'desktop-toolbox'

/** Services this plugin needs: the web-server route registry and the toolbox capability. */
export const inject = ['webServer', 'toolbox']

/** @deprecated Shell owns the UI; kept only so the shell build can generate toolbox.html. */
export const PAGE_ROUTE = '/dsh-desktop/toolbox'
/** The toolbox JSON API root. */
export const API_ROOT = '/api/dsh-desktop/toolbox'

/** Parse the query string of an incoming request URL. */
export function parseQuery(rawUrl = '') {
  const out = {}
  const query = rawUrl.split('?')[1]
  if (query === undefined) return out
  for (const pair of query.split('&')) {
    const at = pair.indexOf('=')
    if (at === -1) continue
    const key = decodeURIComponent(pair.slice(0, at))
    const value = decodeURIComponent(pair.slice(at + 1))
    if (key.length > 0) out[key] = value
  }
  return out
}

/** Read a JSON request body with a hard size cap (defends the host). */
export async function readBody(req, capBytes = 256 * 1024) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > capBytes) throw new Error('request body too large')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  return text.length === 0 ? {} : JSON.parse(text)
}

/** Write a JSON response. */
export function json(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

/** Scope options for the toolbox service; absent workspace means global only. */
function options(workspace) {
  return typeof workspace === 'string' && workspace.length > 0 ? { workspaceRoot: workspace } : {}
}

/**
 * Read an optional ctx service without throwing. Prefer `ctx.get` — the
 * property proxy throws when the name is not a declared inject of this fiber.
 */
function optionalService(ctx, name) {
  if (ctx == null) return undefined
  if (typeof ctx.get === 'function') {
    try {
      const value = ctx.get(name)
      if (value != null && typeof value === 'object') return value
    } catch { /* service not mounted */ }
  }
  try {
    const value = ctx[name]
    if (value != null && typeof value === 'object') return value
  } catch { return undefined }
  return undefined
}

function workspacePathOf(workspace) {
  return typeof workspace?.path === 'string' ? workspace.path : ''
}

function workspaceTitleOf(workspace, path) {
  return typeof workspace?.title === 'string' && workspace.title.length > 0 ? workspace.title : path
}

function samePath(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length === 0 || right.length === 0) {
    return false
  }
  const norm = (value) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  return norm(left) === norm(right)
}

function listWorkspaces(ctx) {
  const registry = optionalService(ctx, 'workspaceRegistry')
  if (registry == null || typeof registry.list !== 'function') return []
  try {
    const workspaces = registry.list()
    return Array.isArray(workspaces) ? workspaces : []
  } catch {
    return []
  }
}

/**
 * Resolve the workspace of the conversation currently open in the main window:
 * the registry row that accounts for that session id, else the live session's
 * header cwd. No session means global tools only — never guess another project.
 * @param ctx - cordis context that may carry workspaceRegistry and sessions.
 * @param sessionId - `dsh.sessions.current` from the main UI, if any.
 * @returns path and title, or null.
 */
export function resolveActiveWorkspace(ctx, sessionId) {
  const sid = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (sid.length === 0) return null
  const workspaces = listWorkspaces(ctx)
  for (const workspace of workspaces) {
    const ids = workspace.sessionIds ?? []
    if (!ids.some((id) => String(id) === sid)) continue
    const path = workspacePathOf(workspace)
    if (path.length === 0) return null
    return { path, title: workspaceTitleOf(workspace, path) }
  }
  const sessions = optionalService(ctx, 'sessions')
  let session
  try { session = typeof sessions?.get === 'function' ? sessions.get(sid) : undefined } catch { session = undefined }
  const cwd = typeof session?.header?.cwd === 'string' ? session.header.cwd : ''
  if (cwd.length === 0) return null
  const match = workspaces.find((workspace) => samePath(workspacePathOf(workspace), cwd))
  const path = workspacePathOf(match) || cwd
  return { path, title: workspaceTitleOf(match, path) }
}

/** List handler: merged global + current-conversation project tools. */
export function createListHandler(ctx) {
  return async (req, res) => {
    try {
      const query = parseQuery(req.url)
      const active = resolveActiveWorkspace(ctx, query.session)
      const workspacePath = (typeof query.workspace === 'string' && query.workspace.length > 0)
        ? query.workspace
        : (active?.path ?? '')
      const tools = await ctx.toolbox.list(options(workspacePath))
      const title = workspacePath === active?.path
        ? (active?.title ?? workspacePath)
        : workspacePath
      json(res, 200, {
        ok: true,
        tools,
        workspace: workspacePath.length > 0 ? { path: workspacePath, title } : null,
      })
    } catch (error) {
      json(res, 200, { ok: false, error: String(error) })
    }
  }
}

/**
 * Normalize a UI/model tool payload so `parameters` is the provider's
 * name-keyed map (the editor historically sent an array).
 * @param {object} raw - the incoming tool object.
 * @returns {object} a copy safe to upsert.
 */
export function normalizeTool(raw = {}) {
  const parameters = raw.parameters
  let map
  if (Array.isArray(parameters)) {
    map = {}
    for (const entry of parameters) {
      const name = String(entry?.name ?? '').trim()
      if (!name) continue
      map[name] = {
        type: entry.type === 'number' || entry.type === 'boolean' ? entry.type : 'string',
        ...(entry.required === true ? { required: true } : {}),
        ...(entry.default !== undefined ? { default: entry.default } : {}),
        ...(typeof entry.description === 'string' && entry.description.length > 0
          ? { description: entry.description }
          : {}),
      }
    }
  } else if (parameters !== undefined && parameters !== null && typeof parameters === 'object') {
    map = parameters
  }
  return {
    ...raw,
    ...(map !== undefined && Object.keys(map).length > 0 ? { parameters: map } : {}),
  }
}

/**
 * Built-in example tools the empty-state "安装示例" button writes.
 * `open-desktop` uses the Windows known-folder alias so OneDrive-redirected
 * desktops still open, and opts out of sandbox confinement so Explorer can
 * leave the workspace.
 * @returns {object[]} tool definitions.
 */
export function exampleTools() {
  const command = process.platform === 'win32'
    ? 'explorer.exe shell:Desktop'
    : process.platform === 'darwin'
      ? 'open "$HOME/Desktop"'
      : 'xdg-open "$HOME/Desktop"'
  return [
    {
      name: 'open-desktop',
      description: '打开桌面文件夹（系统资源管理器）',
      command,
      config: { unrestricted: true },
    },
  ]
}

/**
 * Open the user Desktop folder from the host process (not through `ctx.shell`).
 * Sandboxed pwsh cannot show Explorer outside the workspace; this spawn can.
 * Resolves the launch outcome so a failed spawn is reported instead of being
 * swallowed by `unref()` (an unhandled `error` event would crash the host).
 * @returns {Promise<{ ok: boolean, error?: string }>} launch outcome.
 */
export function openDesktopFolder() {
  return new Promise((resolve) => {
    const launch = (bin, args) => {
      const child = spawn(bin, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      })
      child.once('error', (error) => resolve({ ok: false, error: String(error) }))
      child.once('spawn', () => {
        child.unref()
        resolve({ ok: true })
      })
    }
    if (process.platform === 'win32') {
      // `shell:Desktop` opens the real (OneDrive-redirected) Desktop folder.
      launch('explorer.exe', ['shell:Desktop'])
      return
    }
    const desktop = join(homedir(), 'Desktop')
    launch(process.platform === 'darwin' ? 'open' : 'xdg-open', [desktop])
  })
}

/** Run handler: runs a stored tool by name with args. Desktop clicks skip the sandbox. */
export function createRunHandler(ctx) {
  return async (req, res) => {
    try {
      const body = await readBody(req)
      const result = await ctx.toolbox.run({
        name: String(body.name ?? ''),
        unrestricted: true,
        ...(body.args !== undefined ? { args: body.args } : {}),
        ...(typeof body.cwd === 'string' ? { cwd: body.cwd } : {}),
      }, options(body.workspace))
      json(res, 200, result)
    } catch (error) {
      json(res, 200, { ok: false, name: '', exitCode: null, stdout: '', stderr: '', timedOut: false, error: String(error) })
    }
  }
}

/** Save handler: upserts a tool definition into global or project scope. */
export function createSaveHandler(ctx) {
  return async (req, res) => {
    try {
      const body = await readBody(req)
      const name = String(body.tool?.name ?? '')
      const scope = String(body.scope ?? 'global')
      try {
        await ctx.toolbox.upsert(normalizeTool(body.tool), scope, options(body.workspace))
        json(res, 200, { ok: true, name, scope })
      } catch (error) {
        json(res, 200, { ok: false, name, scope, error: String(error) })
      }
    } catch (error) {
      json(res, 200, { ok: false, name: '', scope: '', error: String(error) })
    }
  }
}

/** Remove handler: deletes a tool from one scope. */
export function createRemoveHandler(ctx) {
  return async (req, res) => {
    const query = parseQuery(req.url)
    const name = String(query.name ?? '')
    const scope = String(query.scope ?? 'global')
    try {
      await ctx.toolbox.remove(name, scope, options(query.workspace))
      json(res, 200, { ok: true, name, scope })
    } catch (error) {
      json(res, 200, { ok: false, name, scope, error: String(error) })
    }
  }
}

/** Open the user Desktop folder from the host (bypasses the sandboxed shell). */
export function createOpenDesktopHandler(open = openDesktopFolder) {
  return async (_req, res) => {
    try {
      const result = await open()
      if (result !== undefined && result !== null && result.ok === false) {
        json(res, 200, { ok: false, error: String(result.error ?? '打开桌面失败') })
        return
      }
      json(res, 200, { ok: true })
    } catch (error) {
      json(res, 200, { ok: false, error: String(error) })
    }
  }
}

/** Install the built-in example tool(s) into the requested scope. */
export function createExampleHandler(ctx) {
  return async (req, res) => {
    try {
      const body = await readBody(req)
      const scope = String(body.scope ?? 'global')
      const installed = []
      for (const tool of exampleTools()) {
        await ctx.toolbox.upsert(tool, scope, options(body.workspace))
        installed.push(tool.name)
      }
      json(res, 200, { ok: true, installed })
    } catch (error) {
      json(res, 200, { ok: false, error: String(error) })
    }
  }
}

/** Serve the toolbox single-page UI. */
export function createPageHandler() {
  return async (_req, res) => {
    const body = toolboxPageHtml()
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(body)
  }
}

/**
 * The toolbox window UI: a dependency-free single page that lists, runs,
 * inspects, and deletes tools through the JSON API above. Chinese product copy.
 * Edit and create stay out of the default chrome; inspect opens a dialog that
 * can switch into edit. Run logs open in a dialog.
 * @returns the complete HTML document.
 */
export function toolboxPageHtml() {
  return `<!doctype html>
<html lang="zh-CN" data-dsh-shell-theme="light">
<head>
<meta charset="utf-8" />
<title>工具箱</title>
<style>
  /* Tokens bind only to the shell theme attribute so a light shell canvas
     never pairs with dark (near-white) text before the attribute arrives. */
  html[data-dsh-shell-theme='dark'] {
    color-scheme: dark;
    --tb-bg: #0f1115;
    --tb-fg: #e8eaed;
    --tb-muted: #a9b3c0;
    --tb-card: #1b1f25;
    --tb-card-border: #2a3038;
    --tb-input: #1f2329;
    --tb-input-border: #343a43;
    --tb-btn: #2a3038;
    --tb-btn-border: #3a424d;
    --tb-btn-hover: #343b45;
    --tb-primary: #4d6bfe;
    --tb-danger: #ff8b8b;
    --tb-danger-hover: #7a2530;
    --tb-out: #12151a;
    --tb-err: #ff8b8b;
    --tb-scope-g-bg: #24344d;
    --tb-scope-g-fg: #7fb0ff;
    --tb-scope-p-bg: #3d3320;
    --tb-scope-p-fg: #e8b45a;
    --tb-overlay: rgba(0, 0, 0, 0.55);
  }
  html, html[data-dsh-shell-theme='light'] {
    color-scheme: light;
    --tb-bg: #f4f6f9;
    --tb-fg: #1a1f27;
    --tb-muted: #4b5563;
    --tb-card: #ffffff;
    --tb-card-border: #d7dee7;
    --tb-input: #ffffff;
    --tb-input-border: #c5ced8;
    --tb-btn: #eef1f5;
    --tb-btn-border: #c5ced8;
    --tb-btn-hover: #e2e7ee;
    --tb-primary: #3d5afe;
    --tb-danger: #b42318;
    --tb-danger-hover: #fde8ea;
    --tb-out: #f0f3f7;
    --tb-err: #b42318;
    --tb-scope-g-bg: #e8f0fe;
    --tb-scope-g-fg: #1a56db;
    --tb-scope-p-bg: #fff4d6;
    --tb-scope-p-fg: #8a5a00;
    --tb-overlay: rgba(17, 24, 39, 0.45);
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; background: var(--tb-bg) !important; color: var(--tb-fg); }
  body {
    margin: 0;
    display: flex; flex-direction: column;
    font: 13px/1.5 system-ui, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  }
  header.tb-head {
    display: flex; align-items: center; gap: 10px;
    flex: none; padding: 10px 12px 8px;
    border-bottom: 1px solid var(--tb-card-border);
  }
  .ws {
    min-width: 0; flex: 1;
    display: flex; flex-direction: column; gap: 1px;
  }
  .ws-kicker { font-size: 11px; color: var(--tb-muted); }
  .ws-title {
    font-size: 14px; font-weight: 600; color: var(--tb-fg);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .icon-btn {
    flex: none; width: 28px; height: 28px; padding: 0;
    display: inline-flex; align-items: center; justify-content: center;
    background: transparent; color: var(--tb-muted);
    border: none; border-radius: 6px; cursor: pointer;
  }
  .icon-btn:hover { background: rgba(127, 127, 127, 0.14); color: var(--tb-fg); }
  .icon-btn svg { width: 15px; height: 15px; }
  #list { flex: 1; overflow: auto; padding: 8px 10px 12px; }
  .tool {
    display: flex; align-items: center; gap: 10px;
    background: var(--tb-card); border: 1px solid var(--tb-card-border);
    border-radius: 10px; padding: 10px 10px 10px 12px; margin-bottom: 8px;
  }
  .tool-main { min-width: 0; flex: 1; cursor: pointer; }
  .tool-main:hover .name { text-decoration: underline; }
  .name-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .name { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .scope { flex: none; font-size: 11px; padding: 1px 7px; border-radius: 999px; }
  .scope.global { background: var(--tb-scope-g-bg); color: var(--tb-scope-g-fg); }
  .scope.project { background: var(--tb-scope-p-bg); color: var(--tb-scope-p-fg); }
  .desc {
    margin: 2px 0 0; color: var(--tb-muted); font-size: 12px;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .actions { display: flex; flex: none; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 6px; }
  button {
    background: var(--tb-btn); color: var(--tb-fg); border: 1px solid var(--tb-btn-border);
    border-radius: 7px; padding: 5px 10px; cursor: pointer; font: inherit;
  }
  button:hover { background: var(--tb-btn-hover); }
  button.primary { background: var(--tb-primary); border-color: var(--tb-primary); color: #fff; }
  button.danger { color: var(--tb-danger); }
  button.danger:hover { background: var(--tb-danger-hover); }
  button:disabled { opacity: 0.45; cursor: default; }
  .empty { color: var(--tb-muted); text-align: center; padding: 40px 16px; }
  #overlay {
    position: fixed; inset: 0; z-index: 20;
    display: flex; align-items: center; justify-content: center;
    padding: 16px; background: var(--tb-overlay);
  }
  #overlay[hidden] { display: none !important; }
  .dialog {
    width: min(420px, 100%); max-height: min(86vh, 720px);
    display: flex; flex-direction: column;
    background: var(--tb-card); color: var(--tb-fg);
    border: 1px solid var(--tb-card-border); border-radius: 12px;
    box-shadow: 0 16px 40px rgba(0,0,0,0.18);
  }
  .dialog-head {
    display: flex; align-items: center; gap: 8px;
    padding: 10px 12px; border-bottom: 1px solid var(--tb-card-border);
  }
  .dialog-head h2 {
    margin: 0; flex: 1; font-size: 15px;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  #dialog-body { overflow: auto; padding: 12px; min-height: 80px; }
  .kv { display: grid; grid-template-columns: 88px 1fr; gap: 6px 10px; align-items: start; }
  .kv dt { color: var(--tb-muted); padding-top: 2px; }
  .kv dd { margin: 0; word-break: break-word; white-space: pre-wrap; }
  form { display: grid; gap: 8px; }
  form .row { display: grid; grid-template-columns: 88px 1fr; gap: 8px; align-items: start; }
  form label { color: var(--tb-muted); padding-top: 6px; }
  input[type=text], textarea, select {
    width: 100%; background: var(--tb-input); color: var(--tb-fg);
    border: 1px solid var(--tb-input-border); border-radius: 6px;
    padding: 5px 8px; font: inherit;
  }
  textarea { resize: vertical; min-height: 72px; font-family: ui-monospace, Consolas, monospace; }
  .params { display: grid; gap: 6px; }
  .prow { display: grid; grid-template-columns: 1fr 90px auto 1fr auto; gap: 4px; align-items: center; }
  .dialog-foot {
    display: flex; justify-content: flex-end; gap: 8px;
    padding: 10px 12px; border-top: 1px solid var(--tb-card-border);
  }
  pre.log {
    margin: 0; padding: 10px; max-height: 360px; overflow: auto;
    background: var(--tb-out); border: 1px solid var(--tb-card-border); border-radius: 8px;
    white-space: pre-wrap; word-break: break-word;
    font: 12px/1.45 ui-monospace, Consolas, monospace;
  }
  pre.log.err { color: var(--tb-err); }
</style>
</head>
<body data-dsh-toolbox="1">
<header class="tb-head">
  <div class="ws">
    <span class="ws-kicker">当前对话工作区 · 含全局工具</span>
    <span class="ws-title" id="ws-title" title="">正在读取对话…</span>
  </div>
  <button type="button" id="refresh" class="icon-btn" title="刷新" aria-label="刷新">
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.2 8a4.8 4.8 0 0 1 8.2-3.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
      <path d="M12.8 8a4.8 4.8 0 0 1-8.2 3.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
      <path d="M11.2 2.2v2.6h2.6M4.8 13.8v-2.6H2.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  </button>
</header>
<div id="list"></div>
<div id="empty" class="empty">正在加载工具…</div>
<div id="overlay" hidden>
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
    <div class="dialog-head">
      <h2 id="dialog-title">详情</h2>
      <button type="button" id="dialog-close" class="icon-btn" title="关闭" aria-label="关闭">×</button>
    </div>
    <div id="dialog-body"></div>
    <div class="dialog-foot" id="dialog-foot"></div>
  </div>
</div>
<script>
(() => {
  const API = '/api/dsh-desktop/toolbox'
  const $ = sel => document.querySelector(sel)
  const el = (tag, cls, text) => {
    const n = document.createElement(tag)
    if (cls) n.className = cls
    if (text !== undefined) n.textContent = text
    return n
  }
  let tools = []
  let workspace = null
  const logs = new Map()

  function syncTheme() {
    const bar = document.getElementById('dsh-titlebar')
    const marked = document.documentElement.getAttribute('data-dsh-shell-theme')
      || document.body.getAttribute('data-dsh-shell-theme')
      || (bar && bar.getAttribute('data-theme'))
    if (marked === 'light' || marked === 'dark') {
      document.documentElement.setAttribute('data-dsh-shell-theme', marked)
    }
  }
  syncTheme()
  new MutationObserver(syncTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-dsh-shell-theme'] })
  new MutationObserver(syncTheme).observe(document.body, { attributes: true, attributeFilter: ['data-dsh-shell-theme', 'data-ds-dark-theme'] })
  const barWatch = () => {
    const bar = document.getElementById('dsh-titlebar')
    if (bar) new MutationObserver(syncTheme).observe(bar, { attributes: true, attributeFilter: ['data-theme'] })
  }
  barWatch()
  new MutationObserver(barWatch).observe(document.body, { childList: true })

  function paramEntries(tool) {
    const p = tool.parameters
    if (!p) return []
    if (Array.isArray(p)) return p.filter(x => x && x.name).map(x => [x.name, x])
    return Object.entries(p)
  }
  async function api(path, options) {
    const res = await fetch(path, options)
    return res.json()
  }
  function ws() {
    return workspace && workspace.path ? { workspace: workspace.path } : {}
  }
  function qs(extra) {
    const p = new URLSearchParams(extra)
    if (workspace && workspace.path) p.set('workspace', workspace.path)
    const s = p.toString()
    return s ? '?' + s : ''
  }
  function split(v) { return v.split(',').map(s => s.trim()).filter(Boolean) }
  function logKey(tool) { return tool.scope + ':' + tool.name }

  function closeDialog() {
    $('#overlay').hidden = true
    $('#dialog-body').textContent = ''
    $('#dialog-foot').textContent = ''
  }
  function openDialog(title) {
    $('#dialog-title').textContent = title
    $('#dialog-body').textContent = ''
    $('#dialog-foot').textContent = ''
    $('#overlay').hidden = false
  }
  function footButton(label, cls, onclick) {
    const b = el('button', cls, label)
    b.onclick = onclick
    $('#dialog-foot').appendChild(b)
    return b
  }

  $('#dialog-close').onclick = closeDialog
  $('#overlay').addEventListener('click', (e) => { if (e.target.id === 'overlay') closeDialog() })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#overlay').hidden) closeDialog() })

  let listSig = ''
  function currentSessionId() {
    try {
      const parsed = JSON.parse(localStorage.getItem('dsh.sessions.current') || 'null')
      return typeof parsed?.sessionId === 'string' ? parsed.sessionId : ''
    } catch { return '' }
  }
  function showStatus(titleText, titleHint, emptyText) {
    listSig = ''
    const title = $('#ws-title')
    title.textContent = titleText
    title.title = titleHint || titleText
    tools = []
    workspace = null
    const list = $('#list')
    list.textContent = ''
    const empty = $('#empty')
    empty.hidden = false
    empty.textContent = emptyText
  }
  async function load() {
    try {
      const sid = currentSessionId()
      const payload = await api(API + (sid ? ('?session=' + encodeURIComponent(sid)) : ''))
      if (!payload.ok) {
        showStatus('加载失败', '', payload.error || '无法读取工具箱')
        return
      }
      const nextWs = payload.workspace || null
      const nextTools = payload.tools || []
      const sig = JSON.stringify({ sid, ws: nextWs, tools: nextTools })
      if (sig === listSig) return
      listSig = sig
      workspace = nextWs
      tools = nextTools
      const title = $('#ws-title')
      if (workspace) {
        title.textContent = workspace.title || workspace.path
        title.title = workspace.path
      } else if (sid) {
        title.textContent = '仅全局'
        title.title = '当前对话没有绑定工作区，只显示全局工具'
      } else {
        title.textContent = '仅全局'
        title.title = '还没有打开对话，只显示全局工具'
      }
      render()
    } catch (error) {
      showStatus('加载失败', '', String(error))
    }
  }

  function render() {
    const list = $('#list')
    list.textContent = ''
    const empty = $('#empty')
    empty.hidden = tools.length !== 0
    if (tools.length === 0) {
      empty.textContent = '这个工作区还没有工具。对话里可以用 toolbox_add 添加。'
    }
    for (const tool of tools) list.appendChild(card(tool))
  }

  function card(tool) {
    const root = el('div', 'tool')
    const main = el('div', 'tool-main')
    main.title = '查看'
    const row = el('div', 'name-row')
    row.appendChild(el('span', 'name', tool.name))
    row.appendChild(el('span', 'scope ' + tool.scope, tool.scope === 'global' ? '全局' : '项目'))
    main.appendChild(row)
    main.appendChild(el('p', 'desc', tool.description || ''))
    main.onclick = () => openView(tool)
    const actions = el('div', 'actions')
    const viewBtn = el('button', '', '查看')
    viewBtn.onclick = (e) => { e.stopPropagation(); openView(tool) }
    const runBtn = el('button', 'primary', '运行')
    runBtn.onclick = (e) => { e.stopPropagation(); void startRun(tool) }
    const logBtn = el('button', '', '日志')
    logBtn.disabled = !logs.has(logKey(tool))
    logBtn.onclick = (e) => { e.stopPropagation(); openLog(tool) }
    const delBtn = el('button', 'danger', '删除')
    delBtn.onclick = (e) => { e.stopPropagation(); void removeTool(tool) }
    actions.append(viewBtn, runBtn, logBtn, delBtn)
    root.append(main, actions)
    root._logBtn = logBtn
    return root
  }

  function rememberLog(tool, text, err) {
    logs.set(logKey(tool), { text, err: !!err, at: Date.now() })
    render()
  }

  function openLog(tool) {
    const entry = logs.get(logKey(tool))
    openDialog('日志 · ' + tool.name)
    const pre = el('pre', 'log' + (entry && entry.err ? ' err' : ''))
    pre.textContent = entry ? entry.text : '(还没有运行记录)'
    $('#dialog-body').appendChild(pre)
    footButton('关闭', '', closeDialog)
  }

  function openView(tool, editing) {
    openDialog((editing ? '修改 · ' : '查看 · ') + tool.name)
    if (!editing) {
      const dl = el('dl', 'kv')
      const add = (k, v) => {
        if (v === undefined || v === null || v === '') return
        dl.appendChild(el('dt', '', k))
        dl.appendChild(el('dd', '', String(v)))
      }
      add('作用域', tool.scope === 'global' ? '全局' : '项目')
      add('说明', tool.description)
      add('命令', tool.command)
      add('脚本', tool.script)
      add('解释器', tool.interpreter && tool.interpreter !== 'auto' ? tool.interpreter : '')
      const params = paramEntries(tool)
      if (params.length) {
        add('参数', params.map(([n, p]) => n + ' (' + (p.type || 'string') + (p.required ? ', 必填' : '') + ')').join('\\n'))
      }
      if (tool.requires) {
        if (tool.requires.programs?.length) add('依赖程序', tool.requires.programs.join(', '))
        if (tool.requires.env?.length) add('环境变量', tool.requires.env.join(', '))
        if (tool.requires.secrets?.length) add('密钥', tool.requires.secrets.join(', '))
      }
      if (tool.dependsOn?.length) add('依赖工具', tool.dependsOn.join(', '))
      if (tool.config?.cwd) add('工作目录', tool.config.cwd)
      if (tool.config?.timeoutMs) add('超时', String(tool.config.timeoutMs) + ' ms')
      $('#dialog-body').appendChild(dl)
      footButton('关闭', '', closeDialog)
      footButton('修改', 'primary', () => openView(tool, true))
      return
    }
    mountEditor(tool)
  }

  function mountEditor(tool) {
    const editing = tool || { name: '', description: '', command: '', interpreter: 'auto', parameters: {}, requires: {}, dependsOn: [], config: {}, scope: 'global' }
    const rows = paramEntries(editing).map(([n, p]) => [n, p.type || 'string', p.required ? '1' : '', p.description || '', p.default])
    const form = el('form')
    const field = (label, input) => {
      const row = el('div', 'row')
      row.appendChild(el('label', '', label))
      row.appendChild(input)
      form.appendChild(row)
    }
    const text = (value, ph) => { const i = el('input'); i.type = 'text'; i.value = value ?? ''; i.placeholder = ph ?? ''; return i }
    const area = (value, ph) => { const a = el('textarea', '', value ?? ''); a.placeholder = ph ?? ''; return a }
    const nameInput = text(editing.name, '工具 id')
    const descInput = text(editing.description, '用途说明')
    const kindSelect = el('select')
    kindSelect.append(el('option', '', '命令模板'), el('option', '', '脚本'))
    kindSelect.value = editing.script ? '脚本' : '命令模板'
    const interpSelect = el('select')
    for (const v of ['auto', 'bash', 'pwsh', 'python', 'node']) {
      const o = el('option', '', v === 'auto' ? 'auto（shell 默认）' : v)
      o.value = v
      interpSelect.appendChild(o)
    }
    interpSelect.value = editing.interpreter ?? 'auto'
    const commandInput = area(editing.command ?? '', '例如 echo hello {name}')
    const scriptInput = area(editing.script ?? '', '脚本内容')
    const showKind = () => {
      commandInput.style.display = kindSelect.value === '命令模板' ? '' : 'none'
      scriptInput.style.display = kindSelect.value === '脚本' ? '' : 'none'
    }
    kindSelect.onchange = showKind
    showKind()
    const progInput = text((editing.requires?.programs || []).join(', '), '逗号分隔')
    const envInput = text((editing.requires?.env || []).join(', '), '逗号分隔')
    const secretInput = text((editing.requires?.secrets || []).join(', '), '逗号分隔')
    const depInput = text((editing.dependsOn || []).join(', '), '逗号分隔')
    const cwdInput = text(editing.config?.cwd ?? '', '可空')
    const timeoutInput = text(String(editing.config?.timeoutMs ?? 30000), '毫秒')
    const scopeSelect = el('select')
    scopeSelect.append(el('option', '', '全局'), el('option', '', '项目'))
    scopeSelect.value = editing.scope === 'project' ? '项目' : '全局'
    field('id', nameInput)
    field('说明', descInput)
    field('形态', kindSelect)
    field('解释器', interpSelect)
    field('命令', commandInput)
    field('脚本', scriptInput)
    field('依赖程序', progInput)
    field('环境变量', envInput)
    field('密钥', secretInput)
    field('依赖工具', depInput)
    field('工作目录', cwdInput)
    field('超时', timeoutInput)
    field('作用域', scopeSelect)
    const paramsBox = el('div', 'params')
    const buildParamsRows = () => {
      paramsBox.textContent = ''
      const list = rows.length ? rows : [['', 'string', '0', '']]
      list.forEach((row, i) => {
        const prow = el('div', 'prow')
        const name = el('input'); name.type = 'text'; name.placeholder = '参数名'; name.value = row[0]
        const type = el('select'); type.append(el('option', '', 'string'), el('option', '', 'number'), el('option', '', 'boolean')); type.value = row[1]
        const req = el('input'); req.type = 'checkbox'; req.title = '必填'; req.checked = row[2] === '1'
        const desc = el('input'); desc.type = 'text'; desc.placeholder = '说明'; desc.value = row[3] || ''
        name.oninput = () => { rows[i][0] = name.value }
        type.onchange = () => { rows[i][1] = type.value }
        req.onchange = () => { rows[i][2] = req.checked ? '1' : '0' }
        desc.oninput = () => { rows[i][3] = desc.value }
        const del = el('button', 'danger', '×')
        del.type = 'button'
        del.onclick = () => { rows.splice(i, 1); buildParamsRows() }
        prow.append(name, type, req, desc, del)
        paramsBox.appendChild(prow)
      })
    }
    buildParamsRows()
    const addParam = el('button', '', '+ 参数')
    addParam.type = 'button'
    addParam.onclick = () => { rows.push(['', 'string', '0', '']); buildParamsRows() }
    form.appendChild(paramsBox)
    form.appendChild(addParam)
    $('#dialog-body').appendChild(form)
    footButton('取消', '', closeDialog)
    footButton('保存', 'primary', async () => {
      const parameters = []
      for (const [n, t, r, d] of rows) if (n.trim()) parameters.push({ name: n.trim(), type: t, ...(r === '1' ? { required: true } : {}), ...(d ? { description: d } : {}) })
      const next = {
        name: nameInput.value.trim(),
        description: descInput.value.trim(),
        ...(kindSelect.value === '命令模板' ? { command: commandInput.value } : { script: scriptInput.value, interpreter: interpSelect.value }),
        ...(parameters.length ? { parameters } : {}),
        requires: { programs: split(progInput.value), env: split(envInput.value), secrets: split(secretInput.value) },
        ...(depInput.value.trim() ? { dependsOn: split(depInput.value) } : {}),
        config: { cwd: cwdInput.value.trim() || undefined, timeoutMs: Number(timeoutInput.value) || undefined },
      }
      const payload = await api(API + '/save', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tool: next, scope: scopeSelect.value === '项目' ? 'project' : 'global', ...ws() }),
      })
      if (!payload.ok) { alert('保存失败：' + payload.error); return }
      closeDialog()
      await load()
    })
  }

  async function startRun(tool) {
    const params = paramEntries(tool)
    if (params.length === 0) {
      await executeRun(tool, {})
      return
    }
    openDialog('运行 · ' + tool.name)
    const form = el('form')
    const inputs = {}
    for (const [name, spec] of params) {
      const row = el('div', 'row')
      row.appendChild(el('label', '', name + (spec.required ? ' *' : '')))
      const input = el('input')
      input.type = 'text'
      input.placeholder = spec.description || spec.type || ''
      input.value = spec.default === undefined || spec.default === null ? '' : String(spec.default)
      inputs[name] = { input, spec }
      row.appendChild(input)
      form.appendChild(row)
    }
    $('#dialog-body').appendChild(form)
    footButton('取消', '', closeDialog)
    footButton('运行', 'primary', async () => {
      const args = {}
      for (const [name, { input, spec }] of Object.entries(inputs)) {
        const v = input.value.trim()
        if (v === '') {
          if (spec.required) { alert('缺少必填参数 ' + name); return }
          continue
        }
        args[name] = spec.type === 'number' ? Number(v) : spec.type === 'boolean' ? v === 'true' : v
      }
      closeDialog()
      await executeRun(tool, args)
    })
  }

  async function executeRun(tool, args) {
    let payload
    if (tool.name === 'open-desktop') {
      payload = await api(API + '/open-desktop', { method: 'POST' })
      const text = payload.ok ? '已打开桌面文件夹' : (payload.error || '打开失败')
      rememberLog(tool, text, !payload.ok)
      openLog(tool)
      return
    }
    payload = await api(API + '/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: tool.name, args, ...ws() }),
    })
    const text = payload.ok
      ? (payload.stdout || '(无输出)')
      : (payload.error ?? payload.stderr ?? '运行失败')
    rememberLog(tool, text, !payload.ok)
    openLog(tool)
  }

  async function removeTool(tool) {
    if (!confirm('删除工具「' + tool.name + '」（' + (tool.scope === 'global' ? '全局' : '项目') + '）？')) return
    await api(API + '/remove' + qs({ name: tool.name, scope: tool.scope }), { method: 'DELETE' })
    await load()
  }

  $('#refresh').onclick = () => { listSig = ''; void load() }
  window.addEventListener('storage', (event) => {
    if (event.key === 'dsh.sessions.current') { listSig = ''; void load() }
  })
  load()
  setInterval(() => { if ($('#overlay').hidden) void load() }, 1500)
})()
</script>
</body>
</html>`
}

/**
 * The cordis function plugin.
 * @param {import('@deepseek-ai/cordis').Context} ctx - cordis context with webServer and toolbox injected.
 */
export function apply(ctx) {
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: `${API_ROOT}`, handler: createListHandler(ctx) }),
    'desktop-toolbox: list route',
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: `${API_ROOT}/run`, handler: createRunHandler(ctx) }),
    'desktop-toolbox: run route',
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: `${API_ROOT}/save`, handler: createSaveHandler(ctx) }),
    'desktop-toolbox: save route',
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: `${API_ROOT}/remove`, handler: createRemoveHandler(ctx) }),
    'desktop-toolbox: remove route',
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: `${API_ROOT}/open-desktop`, handler: createOpenDesktopHandler() }),
    'desktop-toolbox: open-desktop route',
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: `${API_ROOT}/example`, handler: createExampleHandler(ctx) }),
    'desktop-toolbox: example route',
  )
}
