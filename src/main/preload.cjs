/**
 * Frameless-window title bar injected into every page the shell loads (the
 * splash document and the dsh web UI).
 *
 * The shell creates the BrowserWindow with `frame: false`, so this script owns
 * the whole window chrome: a drag region with the app brand, and the three
 * window-control buttons. It talks to the main process over IPC:
 *
 *   renderer -> main  'window-control'  ('minimize' | 'maximize' | 'close')
 *   renderer -> main  'dsh-shell-theme' (sync) — Host/OS-resolved dark|light
 *   main     -> renderer  'window-maximized'   (boolean)
 *   main     -> renderer  'window-fullscreen'  (boolean)
 *   main     -> renderer  'dsh-shell-theme'    (dark|light) when OS theme flips
 *
 * Theme rules: start from the Host settings preference (same as ui-theme), then
 * follow `body[data-ds-dark-theme]` once the web UI boots so Appearance changes
 * stay live. Never default to light merely because the attribute is still
 * missing — that is what painted a white title-bar flash on dark launches.
 *
 * This file is CommonJS (Electron sandboxed preloads require CJS and cannot be
 * ESM); it ships as `dist/main/preload.cjs` next to the compiled main process.
 * @module dsh-desktop/main/preload
 */
'use strict'

const { ipcRenderer, webFrame } = require('electron')

/** DOM id of the injected title bar; also the guard against double injection. */
const BAR_ID = 'dsh-titlebar'
/** Height in px of the bar; the content CSS reserves the same amount. */
const BAR_HEIGHT = 40

/** Host/OS theme known before the web UI marks the body (avoids light flash). */
let shellTheme = (() => {
  try {
    const mode = ipcRenderer.sendSync('dsh-shell-theme')
    return mode === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
})()

/** Whether the web document has applied its boot theme at least once. */
let webThemeReady = false

/** Injected CSS: frosted-glass bar with a soft gradient, drag region, buttons. */
const TITLEBAR_CSS = `
#${BAR_ID} {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: ${BAR_HEIGHT}px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  -webkit-app-region: drag;
  user-select: none;
  z-index: 2147483000;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC',
    'Hiragino Sans GB', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif;
  font-size: 13px;
  letter-spacing: 0.01em;
  backdrop-filter: blur(20px) saturate(150%);
  -webkit-backdrop-filter: blur(20px) saturate(150%);
  box-sizing: border-box;
}
#${BAR_ID}[data-theme='dark'] {
  /* Near-opaque base so the canvas never shows through as a white strip. */
  background: linear-gradient(180deg, rgba(28, 32, 40, 0.96), rgba(18, 21, 27, 0.94));
  color: #e8eaed;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
#${BAR_ID}[data-theme='light'] {
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.96), rgba(244, 246, 249, 0.94));
  color: #1f2329;
  border-bottom: 1px solid rgba(0, 0, 0, 0.09);
}
#${BAR_ID} .dsh-tb-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-left: 12px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  pointer-events: none;
}
#${BAR_ID} .dsh-tb-brand svg {
  flex: none;
}
#${BAR_ID} .dsh-tb-title {
  font-weight: 600;
  opacity: 0.92;
}
#${BAR_ID} .dsh-tb-controls {
  display: flex;
  align-items: stretch;
  height: 100%;
  -webkit-app-region: no-drag;
}
#${BAR_ID} .dsh-tb-btn {
  width: 46px;
  height: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  margin: 0;
  padding: 0;
  background: transparent;
  color: inherit;
  cursor: default;
  transition: background 0.15s ease;
}
#${BAR_ID}[data-theme='dark'] .dsh-tb-btn:hover {
  background: rgba(255, 255, 255, 0.12);
}
#${BAR_ID}[data-theme='light'] .dsh-tb-btn:hover {
  background: rgba(0, 0, 0, 0.07);
}
#${BAR_ID} .dsh-tb-btn.dsh-tb-close:hover {
  background: #e81123;
  color: #ffffff;
}
#${BAR_ID} .dsh-tb-btn svg {
  display: block;
}
#${BAR_ID} .dsh-tb-btn .icon-restore {
  display: none;
}
#${BAR_ID}[data-maximized='true'] .icon-max {
  display: none;
}
#${BAR_ID}[data-maximized='true'] .icon-restore {
  display: block;
}
html, body {
  box-sizing: border-box;
}
body {
  padding-top: ${BAR_HEIGHT}px !important;
}
`

/** Brand mark: matches the app icon (assets/icon.png) — dark rounded tile
 * with the blue accent bar and a terminal prompt glyph. */
const BRAND_SVG = `
<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
  <rect x="1" y="1" width="16" height="16" rx="3.5" fill="#101830"/>
  <rect x="1" y="1" width="16" height="2" rx="1" fill="#4d82ff"/>
  <path d="M6 6.25L8.75 8.5L6 10.75" stroke="#d6e1f5" stroke-width="1.1"
    stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  <path d="M6 11.75h6.5" stroke="#d6e1f5" stroke-width="1.1" stroke-linecap="round"/>
</svg>
`

const ICON_MINIMIZE = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2 6h8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>'

const ICON_MAXIMIZE = '<svg class="icon-max" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><rect x="2.25" y="2.25" width="9.5" height="9.5" rx="1.75" stroke="currentColor" stroke-width="1.25"/></svg>'

const ICON_RESTORE = '<svg class="icon-restore" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><rect x="2.5" y="4.5" width="7.5" height="7.5" rx="1.5" stroke="currentColor" stroke-width="1.25"/><path d="M4.5 4.5V3.5A1.25 1.25 0 0 1 5.75 2.25H10A1.25 1.25 0 0 1 11.25 3.5V7.75A1.25 1.25 0 0 1 10 9" stroke="currentColor" stroke-width="1.25" fill="none"/></svg>'

const ICON_CLOSE = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>'

/** True while the shell shows its local splash document (a data: URL). */
function isSplash() {
  return location.protocol === 'data:'
}

/** Toolbox is the shell-owned local page (file: or data: error fallback). */
function isToolbox() {
  if (document.body?.getAttribute('data-dsh-toolbox') === '1') return true
  const path = location.pathname.replace(/\\/g, '/')
  return path.endsWith('/toolbox.html') || path.includes('/dsh-desktop/toolbox')
}

/**
 * Resolve the bar theme.
 * Splash / toolbox / pre-boot web: Host settings (shellTheme).
 * After web boot: body[data-ds-dark-theme] wins.
 */
function currentTheme() {
  if (isSplash()) {
    const marked = document.body?.getAttribute('data-dsh-shell-theme')
    if (marked === 'light' || marked === 'dark') return marked
    return shellTheme
  }
  if (isToolbox()) return shellTheme
  if (webThemeReady || document.body.hasAttribute('data-ds-dark-theme')) {
    webThemeReady = true
    return document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light'
  }
  return shellTheme
}

function applyTheme(bar) {
  const mode = currentTheme()
  if (bar) bar.dataset.theme = mode
  document.documentElement.dataset.dshShellTheme = mode
  if (document.body) document.body.dataset.dshShellTheme = mode
}

/** Inject the title bar into the current document; no-op if already present. */
function install() {
  if (document.getElementById(BAR_ID)) return
  if (!document.body) return
  webFrame.insertCSS(TITLEBAR_CSS)
  // Paint only the document canvas while the web UI boots. Never force #root —
  // the React tree owns that layer, and an !important shell color there blanks
  // the assembled UI (white/washed screen) once plugins load.
  if (!isSplash()) {
    const canvas = currentTheme() === 'light' ? '#f4f6f9' : '#0f1115'
    webFrame.insertCSS(`html, body { background: ${canvas} !important; }`)
  }

  const bar = document.createElement('div')
  bar.id = BAR_ID
  applyTheme(bar)
  bar.innerHTML = `
    <div class="dsh-tb-brand">
      ${BRAND_SVG}
      <span class="dsh-tb-title">${isToolbox() ? '工具箱' : 'DeepSeek Harness'}</span>
    </div>
    <div class="dsh-tb-controls">
      <button type="button" class="dsh-tb-btn" data-action="minimize" aria-label="最小化">${ICON_MINIMIZE}</button>
      <button type="button" class="dsh-tb-btn" data-action="maximize" aria-label="最大化">${ICON_MAXIMIZE}${ICON_RESTORE}</button>
      <button type="button" class="dsh-tb-btn dsh-tb-close" data-action="close" aria-label="关闭">${ICON_CLOSE}</button>
    </div>
  `
  document.body.appendChild(bar)

  bar.querySelectorAll('button[data-action]').forEach((button) => {
    button.addEventListener('click', () => {
      ipcRenderer.send('window-control', button.dataset.action)
    })
  })

  ipcRenderer.on('window-maximized', (_event, maximized) => {
    bar.dataset.maximized = maximized ? 'true' : 'false'
  })
  ipcRenderer.on('dsh-shell-theme', (_event, mode) => {
    if (mode === 'light' || mode === 'dark') {
      shellTheme = mode
      applyTheme(bar)
    }
  })

  // Keep the bar in sync when the web UI flips its dark-palette attribute.
  const observer = new MutationObserver(() => {
    webThemeReady = true
    applyTheme(bar)
  })
  observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })

  // If the boot script already ran before we observed, pick it up immediately.
  if (document.body.hasAttribute('data-ds-dark-theme')
    || document.documentElement.style.colorScheme === 'light'
    || document.documentElement.style.colorScheme === 'dark') {
    webThemeReady = true
    applyTheme(bar)
  }
}

/**
 * The official web kernel paints a second boot page (`HARNESS` + spinner)
 * after the desktop splash navigates away. Hide that idle page (keep failures
 * visible) so the user does not see two loaders.
 */
function hideOfficialIdleBoot() {
  if (isSplash()) return
  const body = document.body
  if (!body) return
  if (body.innerText.includes('Failed to load plugins')) return
  const marks = body.querySelectorAll('div')
  for (const mark of marks) {
    if (mark.childElementCount !== 0) continue
    const label = (mark.textContent || '').trim()
    if (label !== 'HARNESS') continue
    const card = mark.parentElement
    const boot = card?.parentElement
    if (!card) continue
    card.style.display = 'none'
    if (boot && boot !== body) {
      boot.style.background = 'transparent'
      boot.style.visibility = 'hidden'
    }
    return
  }
}

function watchOfficialBoot() {
  // The toolbox page is shell-owned — never treat it as the official SPA boot
  // screen, and never hide its body.
  if (isSplash() || isToolbox()) return
  hideOfficialIdleBoot()
  const root = document.getElementById('root') ?? document.body
  const observer = new MutationObserver(() => hideOfficialIdleBoot())
  observer.observe(root, { childList: true, subtree: true, characterData: true })
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    install()
    watchOfficialBoot()
  }, { once: true })
} else {
  install()
  watchOfficialBoot()
}
