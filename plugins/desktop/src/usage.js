/**
 * Desktop capability — Consumer: DeepSeek account balance in the sidebar.
 *
 * A host-side plugin that surfaces the DeepSeek platform balance (¥) in the
 * official web UI without touching the frontend. It reuses the API key the
 * user already configured for `llm-deepseek` (the Models settings page writes
 * it through the credentials service, or it lives in `$DEEPSEEK_API_KEY`), so
 * no second secret is introduced. The key never leaves the host: the browser
 * only ever fetches a same-origin route this plugin registers on the official
 * webserver.
 *
 *   GET /api/dsh-desktop/balance  →  { ok, fetchedAt, isAvailable, balances[] }
 *                                   | { ok: false, error, message }
 *
 * The route handler resolves the connection facts (baseURL + apiKeyEnv) from
 * the `llm-deepseek` settings section at each request, mirroring
 * `resolveAdapterOptions` / `resolveApiKey` in @deepseek-ai/dsh-llm-deepseek,
 * and calls `GET {baseURL}/user/balance` (the documented DeepSeek endpoint).
 *
 * The same plugin taps the index HTML to inject a small zero-dependency
 * widget script: it polls the route, renders the balance into the sidebar
 * footer action area, and falls back to a fixed bottom-left chip when the
 * sidebar never appears. Pure ESM, no runtime dependencies.
 *
 * @module @dsh-desktop/desktop/usage
 */

export const name = 'desktop-usage'

/** Services this plugin needs; the web-server route registry and index taps. */
export const inject = ['webServer']

/** Settings namespace owning the DeepSeek provider connection facts. */
export const LLM_DEEPSEEK_NS = 'llm-deepseek'
/** Environment variable consulted when no credential store is present. */
export const DEFAULT_API_KEY_ENV = 'DEEPSEEK_API_KEY'
/** Public DeepSeek API origin; the internal endpoint comes from $DEEPSEEK_BASE_URL. */
export const PUBLIC_BASE_URL = 'https://api.deepseek.com'
/** The same-origin route the browser widget polls. */
export const BALANCE_ROUTE = '/api/dsh-desktop/balance'
/** Browser widget polling interval. */
export const WIDGET_POLL_MS = 60_000

/**
 * The DeepSeek /user/balance endpoint for a configured base URL: strip a
 * trailing `/v1` (many OpenAI-compatible gateways mount under it, but the
 * balance endpoint is rooted at the origin) and any trailing slashes.
 * @param {string} baseURL - the configured provider endpoint base.
 * @returns {string} origin-level balance endpoint.
 */
export function resolveBalanceURL(baseURL) {
  return `${baseURL.trim().replace(/\/+$/, '').replace(/\/v1$/, '')}/user/balance`
}

/**
 * Normalize the documented /user/balance response body.
 * @param {unknown} body - parsed JSON from DeepSeek.
 * @returns {{ isAvailable: boolean, balances: Array<{ currency: string, total: string, granted: string, toppedUp: string }> }}
 */
export function normalizeBalance(body) {
  const infos = Array.isArray(body?.balance_infos) ? body.balance_infos : []
  return {
    isAvailable: body?.is_available === true,
    balances: infos.map((info) => ({
      currency: String(info?.currency ?? ''),
      total: String(info?.total_balance ?? ''),
      granted: String(info?.granted_balance ?? ''),
      toppedUp: String(info?.topped_up_balance ?? ''),
    })),
  }
}

/**
 * Resolve the DeepSeek bearer token for one request, mirroring the official
 * provider: the credentials service first, then the ambient environment.
 * @param {{ get: (key: string) => unknown }} ctx - cordis context (or a stub).
 * @param {string} apiKeyEnv - credential reference (env-var name).
 * @param {NodeJS.ProcessEnv} [env] - environment mapping (tests stub it).
 * @returns {Promise<string | undefined>} the key, or undefined when absent.
 */
export async function resolveApiKey(ctx, apiKeyEnv, env = process.env) {
  const credentials = ctx.get('credentials')
  if (credentials !== undefined && typeof credentials.resolve === 'function') {
    const hit = await credentials.resolve(apiKeyEnv)
    if (hit?.value !== undefined && String(hit.value).trim().length > 0) {
      return String(hit.value).trim()
    }
  }
  const ambient = env[apiKeyEnv]
  return typeof ambient === 'string' && ambient.trim().length > 0 ? ambient.trim() : undefined
}

/**
 * Read the connection facts the user configured for DeepSeek: the
 * `llm-deepseek` settings section, with the same defaults as
 * `resolveAdapterOptions` (PUBLIC_BASE_URL / DEFAULT_API_KEY_ENV).
 * @param {{ get: (key: string) => unknown }} ctx - cordis context (or a stub).
 * @param {NodeJS.ProcessEnv} [env] - environment mapping (tests stub it).
 * @returns {{ baseURL: string, apiKeyEnv: string }}
 */
export function resolveConnection(ctx, env = process.env) {
  const settings = ctx.get('settings')
  const section = settings?.get?.(LLM_DEEPSEEK_NS) ?? {}
  return {
    baseURL: typeof section.baseURL === 'string' && section.baseURL.trim().length > 0
      ? section.baseURL.trim()
      : (env.DEEPSEEK_BASE_URL ?? PUBLIC_BASE_URL),
    apiKeyEnv: typeof section.apiKeyEnv === 'string' && section.apiKeyEnv.trim().length > 0
      ? section.apiKeyEnv.trim()
      : DEFAULT_API_KEY_ENV,
  }
}

/**
 * Fetch the DeepSeek balance once. Returns a JSON-safe payload for the
 * browser route — never the key, and never a raw upstream body.
 * @param {object} options
 * @param {() => { baseURL: string, apiKeyEnv: string }} options.resolveConnection
 * @param {() => Promise<string | undefined>} options.resolveApiKey
 * @param {typeof fetch} [options.fetchImpl] - fetch implementation (tests inject a fake).
 * @param {(level: string, message: string) => void} [options.log]
 * @returns {Promise<object>} the wire payload.
 */
export async function fetchBalance({
  resolveConnection,
  resolveApiKey,
  fetchImpl = fetch,
  log = () => {},
}) {
  let connection
  let apiKey
  try {
    connection = resolveConnection()
    apiKey = await resolveApiKey()
  } catch (error) {
    log('error', `dsh-desktop/usage: config resolution failed: ${String(error)}`)
    return { ok: false, error: 'config', message: '无法解析 DeepSeek 配置' }
  }
  if (apiKey === undefined) {
    return {
      ok: false,
      error: 'no-api-key',
      message: `未找到 DeepSeek API key（请通过 ${connection.apiKeyEnv} 环境变量或设置页配置）`,
    }
  }
  let response
  try {
    response = await fetchImpl(resolveBalanceURL(connection.baseURL), {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    })
  } catch (error) {
    log('warn', `dsh-desktop/usage: balance fetch failed: ${String(error)}`)
    return { ok: false, error: 'network', message: '无法连接 DeepSeek 余额接口' }
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, error: 'unauthorized', message: `DeepSeek 拒绝了 API key（HTTP ${response.status}）` }
  }
  if (!response.ok) {
    return { ok: false, error: 'http', message: `余额接口返回 HTTP ${response.status}` }
  }
  try {
    const normalized = normalizeBalance(await response.json())
    return { ok: true, fetchedAt: new Date().toISOString(), ...normalized }
  } catch (error) {
    log('warn', `dsh-desktop/usage: balance response parse failed: ${String(error)}`)
    return { ok: false, error: 'parse', message: '余额响应解析失败' }
  }
}

/**
 * Build the same-origin route handler answering the browser widget.
 * @param {object} options - same shape as {@link fetchBalance}.
 * @returns {(req: unknown, res: { writeHead: (code: number, headers: object) => void, end: (body: string) => void }) => Promise<void>}
 */
export function createBalanceHandler(options) {
  return async (_req, res) => {
    const payload = await fetchBalance(options)
    const body = JSON.stringify(payload)
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(body)
  }
}

/**
 * The browser widget: poll the balance route, render into the sidebar footer
 * action area, fall back to a fixed bottom-left chip. Deliberately dependency-
 * free (no React, no bundler): a plain inline script body. The caller wraps
 * this in `<script>…</script>`; the body must never contain a literal
 * `</script>` so the injected HTML cannot be terminated early.
 */
export function widgetScript() {
  return `
(() => {
  if (window.__dshUsageInstalled) return
  window.__dshUsageInstalled = true
  var POLL_MS = ${WIDGET_POLL_MS}
  var root = null
  function mount() {
    if (root) return
    var container = document.querySelector('[class*="footArea"] [class*="footerActions"]')
    if (!container) return
    root = document.createElement('div')
    container.appendChild(root)
  }
  function render(payload) {
    if (!root) mount()
    if (!root) return
    var html
    if (!payload || payload.ok !== true) {
      var msg = payload && payload.message ? payload.message : '余额获取失败'
      html = '<div class="dsh-usage dsh-usage-error" title="点击重试">'
        + '<span class="dsh-usage-label">余额</span>'
        + '<span>' + msg + '</span></div>'
    } else {
      var first = payload.balances && payload.balances[0]
      var total = first ? first.total : '—'
      var sub = []
      if (first && first.granted && Number(first.granted) !== 0) sub.push('赠送 ¥' + first.granted)
      if (first && first.toppedUp && Number(first.toppedUp) !== 0) sub.push('充值 ¥' + first.toppedUp)
      html = '<div class="dsh-usage" title="DeepSeek 余额 · 点击刷新">'
        + '<div class="dsh-usage-row"><span class="dsh-usage-label">余额</span>'
        + '<span class="dsh-usage-total">' + (first ? first.currency + ' ' : '') + total + '</span></div>'
        + (sub.length ? '<div class="dsh-usage-sub">' + sub.join(' · ') + '</div>' : '')
        + '</div>'
    }
    root.innerHTML = html
    root.firstChild.addEventListener('click', refresh)
  }
  function refresh() {
    if (root) root.innerHTML = '<div class="dsh-usage"><span class="dsh-usage-label">余额</span><span>…</span></div>'
    fetch('${BALANCE_ROUTE}', { cache: 'no-store' })
      .then(function (r) { return r.json() })
      .then(render)
      .catch(function () { render({ ok: false, message: '网络错误' }) })
  }
  mount()
  if (!root) {
    // The sidebar never mounted (or its classes changed): pin a fixed chip.
    root = document.createElement('div')
    root.className = 'dsh-usage dsh-usage-chip'
    document.body.appendChild(root)
  }
  refresh()
  setInterval(refresh, POLL_MS)
})()
`
}

/** Widget <style> block, paired with the script body by {@link widgetHtml}. */
const WIDGET_STYLE = `
  .dsh-usage {
    display: flex; flex-direction: column; gap: 2px;
    padding: 6px 10px; margin: 4px 8px;
    border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.25));
    border-radius: 8px;
    background: var(--dsw-alias-bg-layer-1, rgba(255,255,255,.03));
    color: var(--dsw-alias-label-primary, #e6e6e6);
    font-family: system-ui, sans-serif; font-size: 12px; line-height: 1.35;
    cursor: pointer; user-select: none;
  }
  .dsh-usage:hover { border-color: var(--dsw-alias-border-l2, rgba(128,128,128,.5)); }
  .dsh-usage-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
  .dsh-usage-label { color: var(--dsw-alias-label-secondary, #9a9a9a); }
  .dsh-usage-total { font-weight: 600; font-variant-numeric: tabular-nums; }
  .dsh-usage-sub { color: var(--dsw-alias-label-secondary, #9a9a9a); font-size: 11px; }
  .dsh-usage-error { color: var(--dsw-alias-state-error-primary, #ff6b6b); }
  .dsh-usage-chip {
    position: fixed; left: 12px; bottom: 56px; z-index: 9999;
  }
`

/** The complete `<style>` + `<script>` fragment injected before `</head>`. */
export function widgetHtml() {
  return `<style>${WIDGET_STYLE}</style><script>${widgetScript()}</script>`
}

/**
 * The cordis function plugin.
 * @param {import('@deepseek-ai/cordis').Context} ctx - cordis context.
 * @param {object} [config] - from the overlay row.
 */
export function apply(ctx, config = {}) {
  const options = {
    resolveConnection: () => resolveConnection(ctx),
    resolveApiKey: () => resolveApiKey(ctx, resolveConnection(ctx).apiKeyEnv),
    log: (level, message) => ctx.logger?.[level]?.(message),
  }
  const webServer = ctx.webServer
  ctx.effect(
    () => webServer.register({
      kind: 'exact',
      path: BALANCE_ROUTE,
      handler: createBalanceHandler(options),
    }),
    'desktop-usage: balance route',
  )
  ctx.effect(
    () => webServer.tapIndex((html) => html.replace('</head>', `${widgetHtml()}</head>`)),
    'desktop-usage: widget injection',
  )
}
